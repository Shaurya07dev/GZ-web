# Payments and deploy incidents

API on Railway, website on Vercel, data in Firestore, payments on Razorpay.

**There are no database backups and no point-in-time recovery** (owner decision, for now). Nothing deleted or overwritten in Firestore can be restored. Never run `backend/scripts/wipe-*.ts` against production, and write down a document's values before you edit it by hand.

## Where to look

- Razorpay dashboard: the payment, its status, and the order's notes (`gzOrderId`, `gzIntentId`, ...).
- Railway logs, search for: `payments.orphan_capture`, `payments.amount_mismatch`, `orders.paid.revived_from_cancelled`, `orders.sweep.refused_payment_committed`, `coupon.redeem.failed`, `shiprocket.outbound.failed`.
- Firestore: `orders`, `payments`, `orphanPayments`, `reservationIntents`, `auditLog`.

## 1. Payment captured, order not paid

1. In Razorpay, confirm the payment is **captured** and its amount equals the order total. If the amounts differ, do not mark the order paid: refund.
2. **Check the piece has not been sold to someone else** (another `paid` order with the same `artworkId`). If it has, refund in the Razorpay dashboard and stop. With the Payments PR (#81) live, a resent webhook refuses such a payment by itself (the order becomes `paid_conflict` and is refunded automatically), but the script below does not check: never run it for a sold piece.
3. Check the order was not already refunded (`providerRefundId` set). If it was, stop: the same steps would mark it paid again.
4. Resend the webhook (section 3). Or run the script, dry run first:
   ```
   cd backend
   npx tsx scripts/revive-cancelled-order.ts --id ORDER_ID
   npx tsx scripts/revive-cancelled-order.ts --id ORDER_ID --i-understand
   ```
   It needs the production service account and live Razorpay keys (see the top of the script). It does not book the courier.
5. Check the order is `paid`, the piece shows sold, and a shipment exists. If not, use **Finish revived** on the order in the admin console.

## 2. Refunds after a conflict

**Orphan payment** (money for a cancelled order; you get an alert mail). The `/admin/orphan-payments` page in that mail does not exist yet: open `orphanPayments` in the Firestore console. Decide with section 1: refund in the Razorpay dashboard, or mark the order paid. Then set the row's `status` to `refunded`, `reinstated` or `ignored`.

**Gallery reservation that lost the race** (`reservationIntents`, `status: needs_refund`). The API refunds it itself and retries for 24 hours. After `refundGiveUpAt` it stops: check in Razorpay that no refund exists, refund there, and record the refund id on the document.

**Paid order the buyer wants refunded:** admin console, order, **Refund order** (only while paid, confirmed or packed). It cancels the Shiprocket courier first (refused once the parcel is collected), refunds the full total, cancels the order and reverses the artist's settlement in the ledger. A piece the courier never collected goes back on the marketplace; otherwise a `refund_not_relisted` reconciliation flag says why it didn't. (Needs the Payments PR #81 and the Fulfilment PR #82.)

## 3. Resending a webhook

Razorpay retries a failed delivery by itself for a limited time. To send one again yourself, sign it with the webhook secret. Read section 1, steps 2 and 3, first.

```
# payment.json = GET https://api.razorpay.com/v1/payments/pay_XXX (with the live key)
printf '{"event":"payment.captured","payload":{"payment":{"entity":%s}}}' "$(cat payment.json)" > body.json
SIG=$(openssl dgst -sha256 -hmac "$RAZORPAY_WEBHOOK_SECRET" body.json | awk '{print $NF}')
curl -sS -X POST "$API_URL/v1/payments/razorpay/webhook" \
  -H "content-type: application/json" -H "x-razorpay-signature: $SIG" --data-binary @body.json
```

`{"received":true,"matched":true}` means it was applied. `matched:false` means no record matched, or the amount differed: check the logs. Delete `payment.json` and `body.json` afterwards (they hold the buyer's details).

## 4. Pausing checkout

**Do not use `PAYMENTS_MODE` for this.** The only other value, `simulated`, lets buyers mark orders paid for free, and production refuses to start with it.

Instead remove `RAZORPAY_KEY_ID` in Railway (note its value first) and redeploy. Keep `RAZORPAY_WEBHOOK_SECRET`, so payments already made still settle.

- Every new payment (artwork, reservation, remittance, transfer fee) is refused with "Payments are not configured".
- Buyers can still open an order, which holds the piece for 10 minutes.
- Refunds do not work until the key is back.

To resume, restore the key, redeploy, and make one small real payment.

## 5. Rollback

- **API:** Railway, Deployments, redeploy the last good one. The deploy waits for `/v1/health/ready`.
- **Website:** Vercel, Deployments, promote the last good one.
- **Firestore rules:** Firebase console, Firestore, Rules, pick the earlier version.
- **Data is not rolled back.** Orders and ledger entries written by the bad release stay; correct them one at a time.
- **Mobile:** an installed app cannot be rolled back. Ship a fix, then raise `MIN_APP_VERSION_ANDROID` / `MIN_APP_VERSION_IOS` only once it is live in the store.

After any rollback, check `/v1/health/ready`, the marketplace page and one `/verify/` page.
