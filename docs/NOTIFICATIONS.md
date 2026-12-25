# Notifications: who hears what, where, and when

Every event goes out on up to four channels: **email, in the app or website (the bell),
push (phone or browser), and WhatsApp**. This page is the plan, the words, and the list of
things only the account owners can switch on. The tables are generated from the code
(`npm run docs:notifications` in `backend/`), and `npm run check:whatsapp` fails when they
are out of date.

## The path a person takes

| Stage | What they get |
| --- | --- |
| Sign-up | A six-digit code by email. Then the welcome, in all but WhatsApp: the number is not confirmed yet. |
| Phone confirmed | The WhatsApp welcome, written for collector, artist or aggregator, plus email, bell and push. |
| Setting up (artist, aggregator) | "We're checking it" when KYC, GSTIN or bank details go in, then the decision. If a step is missing on day 2, one reminder that names it; one more on day 7; then silence. |
| Using it | Each step of an artwork, order, reservation, sale, transfer and payout, to both sides of it. |
| Security | Password changed, bank account changed, account suspended or closed: always, to the account's owner. |
| Leaving | Request received, then done or declined. |

## The rules

1. **Email** always goes for orders, money and account. Cart reminders and the weekly digest follow the person's settings.
2. **Bell and push** carry the same words as the email. Push goes once per event and follows the "Push notifications" setting. On a phone it plays the normal notification sound, vibrates and shows a banner, also while the app is open; silent mode and Do Not Disturb win.
3. **WhatsApp** needs all of these: the number is confirmed, "WhatsApp updates" is on (confirming the number switches it on, and the screen says so), and `WHATSAPP_UPDATES=true`. A cart reminder is marketing to Meta, so it also needs "News and announcements" on. Replying STOP switches it off, and START switches it back on.
4. **One-time codes and links** never leave the channel they were asked for on.
5. **Timed messages** go between 10:00 and 20:00 India time.
6. News and the weekly digest are off until someone switches them on.

## To switch on (needs the account owners)

Taking this over? Work through [NOTIFICATIONS_HANDOFF.md](NOTIFICATIONS_HANDOFF.md) instead: the same steps as a checklist.

Nothing below needs new code. Until it is done, that channel stays quiet and the others work.

### WhatsApp

1. In `backend/`: `npm run whatsapp:templates` prints all the messages; read them. `-- --submit` sends them to Meta for approval and `-- --status` shows the decisions. **Set `PUBLIC_SITE_URL` to the live website's address first**: each button's address is fixed when Meta approves it, and must be the site the API links to.
2. Meta app > WhatsApp > Configuration: webhook URL `https://<api address>/v1/whatsapp/webhook`, a verify token of your choice, and the `messages` field ticked. Put the same token in `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, and the app's secret (App settings > Basic) in `WHATSAPP_APP_SECRET`.
3. When every template says APPROVED: `WHATSAPP_UPDATES=true`. Meta bills each message.

### Push on Android

Nothing to supply: `google-services.json` is in the project. It needs one try on a real phone.

### Push on iPhone

1. **Decide the bundle ID.** Xcode says `in.galleryzone.app`; the Firebase file is for `com.galleryzone.app`. They must match: either register `in.galleryzone.app` in Firebase and replace `ios/Runner/GoogleService-Info.plist`, or change Xcode.
2. Apple Developer: switch on "Push Notifications" for that app ID, and create an APNs key (.p8).
3. Firebase console > Project settings > Cloud Messaging: upload the .p8 with its Key ID and the Team ID.

### Push in the browser

Firebase console > Project settings > Cloud Messaging > Web Push certificates > generate a key pair. Set `NEXT_PUBLIC_FIREBASE_VAPID_KEY` and `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` on the website. A button then appears on the Notifications page.

### Email

`EMAIL_GO_LIVE.md`. The new messages roughly add one or two emails per person per week, so check the Resend plan.

## On purpose, not sent

- **The walk-in buyer at a gallery, and someone invited by phone only.** They never agreed to hear from us on WhatsApp.
- **Password or email changed inside Firebase itself.** Our servers don't see it happen.
- **Pricing rule proposed, a new agreement version, resale.** Internal, shown at next sign-in, and switched off.
- **Routine admin events on WhatsApp.** Admins get email, bell and push; WhatsApp only for a payment, refund or delivery that needs a person.

## Every message

<!-- generated: npm run docs:notifications -->

### Everyone (20)

| When | Email subject | In-app | Push | WhatsApp |
| --- | --- | --- | --- | --- |
| Someone registers | Welcome to GalleryZone, Priya | yes | yes | no |
| They ask for the confirmation link again | Confirm your email address | no | no | no |
| They ask to reset their password | Reset your GalleryZone password | no | no | no |
| They sign up with email+password | Your GalleryZone verification code is 428103 | no | no | no |
| They ask to reset their password (OTP flow) | Your GalleryZone password reset code is 428103 | no | no | no |
| An admin suspends the account | Your account has been suspended | yes | yes | Your GalleryZone account has been suspended. If you think this is a mistake, reply to the email we've sent you and we'll look again. |
| An admin restores the account | Your account is active again | yes | yes | Your GalleryZone account is active again and you can sign in as normal. |
| The payout bank account is changed or removed | Your payout account was changed | yes | yes | The payout bank account on your GalleryZone profile was changed. It is now: •••• 4821. If this wasn't you, contact support straight away. |
| They ask to deactivate their account | We've received your deactivation request | yes | yes | We've received your request to deactivate your GalleryZone account. Our team will review it and let you know. |
| An admin decides the request | We couldn't deactivate your account yet | yes | yes | We couldn't deactivate your GalleryZone account yet, usually because something is still open. The email we've sent you has the details. |
| An admin completes a deletion request (PII scrubbed, transaction records retained 8yr per section 194-O) | Your GalleryZone account deletion has been processed | yes | yes | Your GalleryZone account has been deleted as you asked. Thank you for being part of GalleryZone. |
| They send a support message | We've got your message: My payout is late | yes | yes | We've got your message about "My payout is late". Someone from GalleryZone will reply by email, usually within one working day. |
| They confirm their phone number (on WhatsApp, this is the welcome) | Your phone number is confirmed | yes | yes | Welcome to GalleryZone, Priya! Your number is confirmed. We'll send your order, delivery and certificate updates here. |
| The same, for an artist | Your phone number is confirmed | yes | yes | Welcome to GalleryZone, Meera! Your number is confirmed. Next: sign the artist agreement, complete your profile, and list your first artwork. We'll send sale, pickup and payout updates here. |
| The same, for an aggregator | Your phone number is confirmed | yes | yes | Welcome to GalleryZone, Kabir! Your number is confirmed. Next: sign the aggregator agreement and get your GSTIN verified, then you can reserve artworks. We'll send reservation, delivery and payment updates here. |
| Their password is changed with the emailed code | Your GalleryZone password was changed | yes | yes | Your GalleryZone password was changed on 4 December at 3:00 pm. If this wasn't you, reset your password now and contact support. |
| They ask for their account to be deleted | We've received your account deletion request | yes | yes | We've received your request to delete your GalleryZone account. Our team will review it and let you know. |
| An admin declines the deletion | We couldn't delete your account yet | yes | yes | We couldn't delete your GalleryZone account yet, usually because something is still open. The email we've sent you has the details. |
| Someone writes through the public contact form | Thanks for writing to GalleryZone | no | no | no |
| Monday morning, if they switched the weekly digest on and there is something new | 6 new artworks on GalleryZone this week | yes | yes | no |

### Collector (17)

| When | Email subject | In-app | Push | WhatsApp |
| --- | --- | --- | --- | --- |
| Their payment is captured | Order confirmed: “Evening Raga, Udaipur” | yes | yes | Thank you! Your payment of ₹18,500 for "Evening Raga, Udaipur" is received and your order is placed. We'll keep you posted here. |
| An admin confirms the order | Order confirmed: “Evening Raga, Udaipur” | yes | yes | Your order for "Evening Raga, Udaipur" is confirmed with the artist. Next, it will be packed. |
| The artist has packed it | “Evening Raga, Udaipur” is packed and ready | yes | yes | Your artwork "Evening Raga, Udaipur" is packed and ready for the courier. |
| The courier has it | “Evening Raga, Udaipur” is on its way | yes | yes | Your artwork "Evening Raga, Udaipur" is on its way to you with Delhivery. We'll message you again when it's out for delivery. |
| It is marked delivered | “Evening Raga, Udaipur” has arrived | yes | yes | Your artwork "Evening Raga, Udaipur" has been delivered. Its certificate and passport are in your account. Tap the NFC chip on the piece with your phone to open them. |
| The order is cancelled | Order cancelled: “Evening Raga, Udaipur” | yes | yes | Your order for "Evening Raga, Udaipur" has been cancelled. If you were charged, the refund is on its way to your original payment method. |
| The gateway declines their payment | Your payment for “Evening Raga, Udaipur” didn't go through | yes | yes | Your payment of ₹18,500 for "Evening Raga, Udaipur" didn't go through. You can try again from your order page. |
| Someone invites them to take or borrow a piece | Arjun Mehta wants to transfer ownership of “Evening Raga, Udaipur” | yes | yes | You have an offer on GalleryZone: Arjun Mehta wants to transfer "Evening Raga, Udaipur" to you. Open the link to review it, then accept or decline. |
| The recipient confirmed; the sender owes the 5% transfer fee | Priya Sharma accepted “Evening Raga, Udaipur” — pay the transfer fee to finish | yes | yes | Good news: Priya Sharma accepted your transfer of "Evening Raga, Udaipur". Pay the transfer fee of ₹5,017 to finish it. |
| The person they invited accepts | Priya Sharma accepted “Evening Raga, Udaipur” | yes | yes | Good news: Priya Sharma accepted "Evening Raga, Udaipur". Its passport now shows the change. |
| The sender cancels an invite | The transfer of “Evening Raga, Udaipur” was cancelled | yes | yes | The offer of "Evening Raga, Udaipur" was cancelled by Arjun Mehta. Nothing has changed for this artwork. |
| The person they invited says no | Priya Sharma declined “Evening Raga, Udaipur” | yes | yes | The offer of "Evening Raga, Udaipur" was declined by Priya Sharma. Nothing has changed for this artwork. |
| The artist posts the printed certificate | Your certificate for “Evening Raga, Udaipur” is on its way | yes | yes | The signed paper certificate for "Evening Raga, Udaipur" is on its way to you. The courier reference is DL1042233, for tracking. |
| A cart sits unpaid for a day, unless they switched cart reminders off | Still thinking about “Evening Raga, Udaipur”? | yes | yes | You left "Evening Raga, Udaipur" in your GalleryZone cart. Each piece is one of a kind, and we can't hold it for you. |
| They paid for a piece that had already gone; the money is refunded | Refund for “Evening Raga, Udaipur”: it is no longer available | yes | yes | We're sorry, "Evening Raga, Udaipur" was no longer available when your payment arrived. ₹18,500 is being refunded to your original payment method. |
| The owner ends a display loan early (both sides hear) | The display loan of “Evening Raga, Udaipur” has ended | yes | yes | The display period for "Evening Raga, Udaipur" has ended. Its owner is Arjun Mehta. Please arrange the return with each other. |
| The courier has it out for delivery | “Evening Raga, Udaipur” is out for delivery | yes | yes | Your artwork "Evening Raga, Udaipur" is out for delivery today. Please keep your phone nearby, and record a video while you open the parcel. |

### Artist (31)

| When | Email subject | In-app | Push | WhatsApp |
| --- | --- | --- | --- | --- |
| They submit an artwork | “Evening Raga, Udaipur” is in review | yes | yes | We've received your artwork "Evening Raga, Udaipur". Our team is reviewing it and we'll message you when it's decided. |
| An admin approves it | “Evening Raga, Udaipur” is now live | yes | yes | Your artwork "Evening Raga, Udaipur" is approved and live on the GalleryZone marketplace. |
| An admin returns it | “Evening Raga, Udaipur” needs changes | yes | yes | Your artwork "Evening Raga, Udaipur" needs a change before it can go live. Reviewer's note: The photograph is too dark to judge the colours. Please re-shoot in daylight. Edit it and send it again. |
| An admin removes a live piece | “Evening Raga, Udaipur” has been delisted | yes | yes | Your artwork "Evening Raga, Udaipur" has been removed from the GalleryZone marketplace. The email we've sent you has the details. |
| Their piece sells on the marketplace | Order Confirmed – Evening Raga, Udaipur (ID: art_44) \| GalleryZone Online Marketplace | yes | yes | Your artwork "Evening Raga, Udaipur" has sold on GalleryZone for ₹21,000! Check the packing guide in your email, then confirm the order in your dashboard. |
| The order is confirmed | Order confirmed: “Evening Raga, Udaipur”, your sale | yes | yes | The order for "Evening Raga, Udaipur" is confirmed. Please pack it and tap "Ready to ship" in your dashboard so we can book the courier. |
| The courier has the piece | “Evening Raga, Udaipur” is on its way, your sale | yes | yes | The artwork you sold, "Evening Raga, Udaipur", is on its way to its new owner. |
| The piece is delivered | “Evening Raga, Udaipur” was delivered, your sale | yes | yes | The artwork you sold, "Evening Raga, Udaipur", has been delivered to its new owner. |
| The order is cancelled | Order cancelled: “Evening Raga, Udaipur”, your sale | yes | yes | The order for your artwork "Evening Raga, Udaipur" was cancelled, so the piece returns to the marketplace. |
| A linked tag is still unlocked after 48 hours | Lock the NFC tag on “Evening Raga, Udaipur” | yes | yes | The NFC tag for "Evening Raga, Udaipur" is not locked yet. The piece can't be dispatched until it is. Open the GalleryZone app, choose the piece and tap the chip. |
| …and after 5 days | Lock the NFC tag on “Evening Raga, Udaipur” | yes | yes | The NFC tag for "Evening Raga, Udaipur" is not locked yet. The piece can't be dispatched until it is. Open the GalleryZone app, choose the piece and tap the chip. |
| …and after 7 days | Lock the NFC tag on “Evening Raga, Udaipur” | yes | yes | The NFC tag for "Evening Raga, Udaipur" is not locked yet. The piece can't be dispatched until it is. Open the GalleryZone app, choose the piece and tap the chip. |
| An admin chases the tag by hand | GalleryZone is waiting on the NFC tag for “Evening Raga, Udaipur” | yes | yes | The NFC tag for "Evening Raga, Udaipur" is not locked yet. The piece can't be dispatched until it is. Open the GalleryZone app, choose the piece and tap the chip. |
| A collector asks for the printed certificate | Physical certificate requested for “Evening Raga, Udaipur” | yes | yes | A collector, Priya Sharma, has asked for a signed paper certificate for "Evening Raga, Udaipur". Please sign it, post it, and mark it sent in your dashboard. |
| An admin approves their KYC | KYC verified | yes | yes | Good news: your KYC has been verified on GalleryZone. |
| An admin rejects their GSTIN | GSTIN needs another look | yes | yes | Your GSTIN needs another look. Reason: The GSTIN belongs to a different legal name. Please correct it on your profile and send it again. |
| They sign the artist agreement | You've signed the GalleryZone Artist MOU | yes | yes | You've signed the GalleryZone artist agreement (version 2026-10-22). A copy of the details is in your email. |
| An admin publishes their blog post | Your post “Notes from a Phad scroll” is published | yes | yes | Your post "Notes from a Phad scroll" is now published on GalleryZone. |
| An admin returns their blog post | Your post “Notes from a Phad scroll” needs changes | yes | yes | Your post "Notes from a Phad scroll" needs a change before we can publish it. The reviewer's note is in your email. |
| A gallery reserves their piece | “Evening Raga, Udaipur” has been reserved by a gallery | yes | yes | Your artwork "Evening Raga, Udaipur" has been reserved for display by Kala Ghar Gallery. Please make sure its NFC tag is locked and the piece is ready to pack. |
| A gallery sends the piece back | “Evening Raga, Udaipur” is coming back to the marketplace | yes | yes | Your artwork "Evening Raga, Udaipur" is coming back from Kala Ghar Gallery and returns to the marketplace. |
| A gallery sells their piece | Sold through Kala Ghar Gallery: “Evening Raga, Udaipur” | yes | yes | Your artwork "Evening Raga, Udaipur" has sold at Kala Ghar Gallery, a GalleryZone partner gallery! |
| GalleryZone books the pickup for an aggregator-channel placement | Artwork Reserved for Consignment – Evening Raga, Udaipur (ID: art_44) \| GalleryZone Aggregator Channel | yes | yes | The courier pickup is being arranged for "Evening Raga, Udaipur", which is going to a partner gallery. The delivery challan and packing guide are in your email. |
| An admin decides an external-sale fee | External-sale fee confirmed: “Evening Raga, Udaipur” | yes | yes | The outside-sale fee for "Evening Raga, Udaipur" (₹2,400) has been confirmed by our team. |
| They request a withdrawal (aggregators too) | Withdrawal request received: ₹14,800 | yes | yes | We've received your request to withdraw ₹14,800. We'll message you when it's decided. |
| An admin pays it out | Payout sent: ₹14,800 | yes | yes | Your payout of ₹14,800 has been sent to the bank account on your profile. It can take 1 to 2 working days to appear. |
| An admin declines it | Withdrawal not approved: ₹14,800 | yes | yes | Your payout of ₹14,800 was not sent, and the money is back in your GalleryZone earnings. The email we've sent you has the details. |
| Setup is unfinished 2 days after joining, and once more at 7 days (aggregators too) | Next step: sign the artist agreement | yes | yes | Hi Meera, your GalleryZone account is almost ready. Next step: sign the artist agreement. It only takes a few minutes. |
| They submit KYC, GSTIN or bank details (aggregators too) | We're checking your KYC | yes | yes | We've received your KYC for review. We'll message you as soon as it has been checked. |
| They mark a piece as sold outside GalleryZone | Marked as sold elsewhere: “Evening Raga, Udaipur” | yes | yes | You marked "Evening Raga, Udaipur" as sold outside GalleryZone, so it has left the marketplace. The fee under review is ₹2,400. We'll message you with the decision. |
| An admin marks a settlement or resale royalty as paid | Settlement paid: ₹14,800 | yes | yes | Your payout of ₹14,800 has been sent to the bank account on your profile. It can take 1 to 2 working days to appear. |

### Aggregator (17)

| When | Email subject | In-app | Push | WhatsApp |
| --- | --- | --- | --- | --- |
| Their reservation completes | Reserved: “Evening Raga, Udaipur” | yes | yes | Your reservation of "Evening Raga, Udaipur" is confirmed. We received your advance of ₹3,700. We'll tell you when the piece is on its way. |
| An admin answers an extension request | You can keep “Evening Raga, Udaipur” longer | yes | yes | Your request to keep "Evening Raga, Udaipur" longer was approved. The details are in your email. |
| A piece has been on display for 20 days (10 days left in window) | 10 days left on display: “Evening Raga, Udaipur” | yes | yes | There are 10 days left to display "Evening Raga, Udaipur". You can record a sale, ask for more time, or get ready to return it. |
| A placement window runs out | Your period has ended: “Evening Raga, Udaipur” | yes | yes | Your display period for "Evening Raga, Udaipur" has ended. Your advance of ₹3,700 is released to your earnings. Please pack the piece using the guide in your email. |
| They return an unsold piece | You returned “Evening Raga, Udaipur” | yes | yes | Your return of "Evening Raga, Udaipur" is recorded. Your advance of ₹3,700 is released to your earnings. |
| They record a sale | Sale recorded: “Evening Raga, Udaipur” | yes | yes | Your sale of "Evening Raga, Udaipur" for ₹21,000 is recorded. The next steps are in your email. |
| GalleryZone dispatches a piece to their venue | Consignment in transit — “Evening Raga, Udaipur” by Meera Iyer | yes | yes | The artwork "Evening Raga, Udaipur" by Meera Iyer is on its way to your venue. The delivery challan is in your email. |
| A payment is received | Payment received: ₹50,000 | yes | yes | We've received your payment of ₹50,000. The receipt is in your email. |
| A cash remittance is paid | Remittance received: ₹21,000 | yes | yes | We've received your cash sale payment of ₹21,000. The receipt is in your email. |
| A paid reservation can't be completed and is refunded | Your reservation payment is being refunded | yes | yes | We couldn't complete your reservation, so ₹3,700 is being refunded to your original payment method. |
| An admin resolves their problem report | Your report on “Evening Raga, Udaipur” is resolved | yes | yes | Your problem report about "Evening Raga, Udaipur" has been resolved. The answer is in your email. |
| They sign the aggregator agreement | You've signed the GalleryZone Aggregator MOU | yes | yes | You've signed the GalleryZone aggregator agreement (version 2026-10-22). A copy of the details is in your email. |
| An admin approves their GSTIN | GSTIN verified | yes | yes | Good news: your GSTIN has been verified on GalleryZone. |
| The courier delivers a reserved piece to their venue | “Evening Raga, Udaipur” has reached your venue | yes | yes | The artwork "Evening Raga, Udaipur" was delivered to your venue. Your display period runs until 4 December 2026. Please check the piece and report any damage today. |
| An admin calls a piece back (the artist hears it is returning) | GalleryZone has called back “Evening Raga, Udaipur” | yes | yes | GalleryZone has called back "Evening Raga, Udaipur" from display. The email we've sent you says what happens next. |
| A cash sale's payment is due within 2 days | Due soon: ₹21,000 from your sale of “Evening Raga, Udaipur” | yes | yes | A reminder: ₹21,000 from your cash sale of "Evening Raga, Udaipur" is due to GalleryZone by 4 December 2026. You can pay it from your settlements page. |
| That date has passed and it is still unpaid | Overdue: ₹21,000 from your sale of “Evening Raga, Udaipur” | yes | yes | The ₹21,000 from your cash sale of "Evening Raga, Udaipur" was due on 4 December 2026 and has not reached us. Please pay it from your settlements page. |

### Admin (18)

| When | Email subject | In-app | Push | WhatsApp |
| --- | --- | --- | --- | --- |
| An artist submits a piece | Review: “Evening Raga, Udaipur” by Meera Iyer | yes | yes | no |
| Someone requests a withdrawal | Withdrawal to approve: ₹14,800 for Meera Iyer | yes | yes | no |
| Someone asks to deactivate | Deactivation requested by Meera Iyer | yes | yes | no |
| A support ticket arrives | Support: My payout is late | yes | yes | no |
| An aggregator reserves a piece (every reservation) | Reservation: “Evening Raga, Udaipur” — ₹4,150 paid | yes | yes | no |
| A piece is reserved far above the offer | Price warning: “Evening Raga, Udaipur” priced 43% above the offer | yes | yes | no |
| Razorpay captures money for an already-cancelled order (buyer closed the sheet fast; /abandon raced the webhook) | Orphan payment: ₹292.22 captured on a cancelled order | yes | yes | GalleryZone team alert: ₹292.22 was captured with no order to match it. Please open the admin console and act on it. |
| An artwork sells on the marketplace | New sale: ₹18,500 for “Evening Raga, Udaipur” | yes | yes | no |
| A payment arrives for a piece the order can no longer have (refunded, or the refund failed) | Refund failed: ₹18,500 on a paid conflict | yes | yes | GalleryZone team alert: a refund of ₹18,500 failed for Evening Raga, Udaipur. Please open the admin console and act on it. |
| An aggregator asks for more time | Extension to decide: “Evening Raga, Udaipur” | yes | yes | no |
| An aggregator reports a problem with a piece | Holding report: “Evening Raga, Udaipur” (Damaged in transit) | yes | yes | no |
| An automatic reservation refund fails | Refund failed: ₹3,700 for Kala Ghar Gallery | yes | yes | GalleryZone team alert: a refund of ₹3,700 to Kala Ghar Gallery failed. Please open the admin console and act on it. |
| A packed order's courier could not be booked | Courier not booked: “Evening Raga, Udaipur” | yes | yes | GalleryZone team alert: no courier could be booked for Evening Raga, Udaipur. Please open the admin console and act on it. |
| Someone submits KYC, GSTIN or bank details | To check: GSTIN from Kala Ghar Gallery | yes | yes | no |
| Someone asks for their account to be deleted | Account deletion requested by Priya Sharma | yes | yes | no |
| An artist marks a piece as sold elsewhere | Sold elsewhere: “Evening Raga, Udaipur” by Meera Iyer | yes | yes | no |
| The courier reports a failed, lost, damaged or returning parcel | Delivery problem: “Evening Raga, Udaipur” (delivery attempt failed) | yes | yes | GalleryZone team alert: the courier reports a problem with Evening Raga, Udaipur (delivery attempt failed). Please open the admin console and act on it. |
| A message arrives through the public contact form | New enquiry (collaboration) from Rohan Kapoor | yes | yes | no |

### Oeuvre

Each also has its email, in-app copy and push.

| WhatsApp template | Words |
| --- | --- |
| `oeuvre_piece_received` | We've received "{{1}}" for review on Oeuvre. We'll message you when it's decided. |
| `oeuvre_piece_approved` | Your piece "{{1}}" is approved on Oeuvre. You can now link its NFC tag. |
| `oeuvre_piece_returned` | Your piece "{{1}}" needs a change before we can approve it on Oeuvre. What to fix: {{2}}. Edit it and send it again. |
| `oeuvre_fee_due` | One step left to transfer "{{1}}" on Oeuvre: pay the {{2}} transfer fee. We'll tell the other person once it's paid. |
| `oeuvre_fee_paid` | We've received your {{2}} transfer fee for "{{1}}". The other person can now accept it. |
| `oeuvre_transfer_received` | The artwork "{{1}}" is being transferred to you on Oeuvre by {{2}}. Accept or decline it by {{3}}, or the transfer will lapse. |
| `oeuvre_transfer_done` | The Oeuvre transfer of "{{1}}" is complete. The new owner is {{2}}, and the passport shows it. |
| `oeuvre_transfer_not_done` | The Oeuvre transfer of "{{1}}" was {{2}}, so ownership has not changed. |
| `oeuvre_payout_sent` | Your Oeuvre payout of {{1}} has been sent to the bank account on your profile. |
| `oeuvre_payout_not_sent` | Your Oeuvre payout of {{1}} was not sent, and the money is back in your Oeuvre earnings. The email we've sent you has the details. |
| `oeuvre_payout_requested` | We've received your request to withdraw {{1}} from Oeuvre. We'll message you when it's decided. |

<!-- /generated -->
