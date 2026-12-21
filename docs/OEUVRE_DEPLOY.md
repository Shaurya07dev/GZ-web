# Oeuvre deploy checklist — galleryzone.art

What has to be configured outside the repo before galleryzone.art
goes live. Walk top-to-bottom; every box must be ticked before the
first customer transaction.

---

## 1. Firestore — one-time

### Deploy composite indexes
`backend/firestore.indexes.json` now carries the Oeuvre-specific
composite indexes. Without them, the expiry sweep and the
invite auto-match will crash with "requires an index" at runtime.

```sh
# From backend/
npx firebase-tools deploy --only firestore:indexes --project galleryzone-prod
```

Verify in the Firebase console → Firestore → Indexes that these
four composite indexes on `oeuvre_transfers` are **Enabled**:

- `(status, expiresAt)` — expiry sweep
- `(artworkId, status)` — one-pending-at-a-time guard
- `(fromUserId, status)` — admin users page
- `(status, toContact.email)` — invite auto-match

Index build can take 1–10 minutes on an empty collection; longer
after there's data. The sweep tolerates missing indexes by throwing,
which is logged — not silent — but it's cleaner to let them build
first.

---

## 2. Railway (backend API)

### Environment variables to set / update

| Var | Value | Why |
| --- | --- | --- |
| `CORS_ORIGINS` | add `https://galleryzone.art` (comma-separated) | Enables frontend-art fetches + rewrites the S3 bucket CORS on next boot (`storage.ts` onModuleInit) |
| `PUBLIC_OEUVRE_SITE_URL` | `https://galleryzone.art` | Used in every Oeuvre email's CTA. Falls back to the literal default if unset, but set it so a staging deploy doesn't link to prod. |

After updating, Railway auto-redeploys the service. Confirm in the
boot log that `bucket CORS set for ..., https://galleryzone.art`
appears.

### Razorpay webhook — verify the endpoint URL

Razorpay dashboard → Webhooks → `payment.captured`, `order.paid`
events must POST to `https://<railway-api>/v1/payments/razorpay/webhook`.

The webhook already routes `gzOeuvreArtworkId` (registration fee)
and `gzOeuvreTransferId` (resale fee) — no new webhook to add.

### RazorpayX (automated payouts) — optional but recommended

RazorpayX is a SEPARATE Razorpay product that sends money out.
With it configured, admin-approving an Oeuvre payout triggers an
actual bank transfer automatically; without it, admin approve
discharges the ledger and the admin does the transfer by hand
from the Razorpay dashboard.

1. Enable RazorpayX on your Razorpay account (one-time, from the
   Razorpay dashboard → Pay Outs section).
2. Set these Railway env vars:

   | Var | Value |
   | --- | --- |
   | `RAZORPAYX_KEY_ID` | API key id from RazorpayX → Settings → API Keys |
   | `RAZORPAYX_KEY_SECRET` | matching secret |
   | `RAZORPAYX_ACCOUNT_NUMBER` | the 13-14 digit virtual account the money leaves from, shown on the RazorpayX dashboard |
   | `RAZORPAYX_WEBHOOK_SECRET` | the secret you choose when registering the webhook below |

3. Register the payout webhook: RazorpayX dashboard → Settings →
   Webhooks → Add webhook:
    - URL: `https://<railway-api>/v1/payments/razorpayx/webhook`
    - Events: `payout.processed`, `payout.reversed`,
      `payout.failed`, `payout.rejected`
    - Alert email: your ops address

All four env vars optional — a missing credential degrades to the
old manual flow. A boot log line "RAZORPAYX_KEY_ID / KEY_SECRET /
ACCOUNT_NUMBER not set" confirms when automation is off.

---

## 3. Firebase Auth

Firebase console → Authentication → Settings → Authorized domains.
Add `galleryzone.art`. Without this, `signInWithPopup` and the
redirect flows refuse with `auth/unauthorized-domain`.

Google sign-in works out of the box once the domain is authorized
(same Firebase project as .in, same OAuth client). No new OAuth
app to create.

---

## 4. Vercel — galleryzone-art project

### First-time project creation

1. Vercel dashboard → Add New → Project → import this monorepo
2. **Root directory**: `frontend-art/`
3. **Framework preset**: Next.js (auto-detected)
4. Install command, build command, output: leave Vercel defaults
   (`npm install`, `next build`, `.next`).

### Environment variables (Production + Preview)

| Var | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Railway API URL, no trailing slash (e.g. `https://gz-web-production.up.railway.app`) |
| `NEXT_PUBLIC_SITE_URL` | `https://galleryzone.art` |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | same as .in |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | same as .in |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | `galleryzone-prod` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | same as .in (one web app) OR a new web app id if you want separate analytics |

The build will refuse to start if `NEXT_PUBLIC_API_URL` is missing
in production (guard in `lib/api.ts`).

### Domain mapping

1. Vercel project → Settings → Domains → add `galleryzone.art` and
   `www.galleryzone.art` (apex + www).
2. DNS: at the registrar, follow Vercel's prompts. Usually an A
   record on the apex + a CNAME on www.
3. Wait for cert issuance (minutes on Vercel's edge).

### Production deploy

Push to `main`, or in the Vercel dashboard trigger a redeploy of
the `galleryzone-art` project. First deploy may take ~3–5 minutes.

---

## 5. Smoke test — in order

Do these in a fresh incognito window against production:

1. **Sign-up**: `/sign-up` → create a new Oeuvre account. Lands on
   `/oeuvre` dashboard (empty).
2. **Add artwork**: fill the form → saves draft → lands on detail
   page with the "pay fee" button visible.
3. **Pay registration fee**: open the fee flow. In Razorpay's
   test-mode or with a real card (₹100) → return → fee status flips
   to paid in the review banner.
4. **Submit for review**: button becomes active → click → status
   moves to "In review". Owner gets a confirmation email, admin
   inbox gets the review-needed email.
5. **Approve** (admin, in frontend-web `/admin/oeuvre/artworks`):
   piece goes to approved. Owner gets the approval email.
6. **Link NFC**: open an Android phone with a tag → `/oeuvre/<id>/
   link-nfc` → write → confirm. (iOS uses the stub for now.)
7. **Transfer**: open a second account on a different email, use
   it as the recipient. Initiate transfer with price, land on
   pay-fee screen. Sender pays 5%. Recipient gets the "ready to
   accept" email (NOT before). Accept → ownership moves, passport
   shows new owner, settlement row appears in `/admin/oeuvre/
   settlements`.
8. **Public passport**: open `/verify/oeuvre/<passportId>` in an
   incognito window → display card renders with the chain.

If any step fails, check:
- Browser console for CSP violations (CSP header is set in
  `next.config.ts`; add any new third party to the right directive)
- Railway logs for CORS rejections (missing origin in CORS_ORIGINS)
- Firestore console for missing-index errors
- Firebase Auth for `unauthorized-domain` on sign-in

---

## 6. Post-launch — not blocking first customers but worth a ticket

- **iOS NFC entitlement**: Apple review for NFC Tag Reading on
  `com.galleryzone.app`. The mobile app auto-detects and falls
  back to the web-app pointer until the entitlement ships — no
  rebuild needed when it clears.
- **Email deliverability**: SendGrid / Postmark / whichever —
  make sure DKIM + SPF are set on `galleryzone.art` so transfer
  emails don't go to spam. (Same provider as .in; just add the
  new sender domain.)
