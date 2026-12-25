# What GalleryZone still lacks

For the person taking over, and for their Claude. Checked against `main` at `ca5a3e4` and the open
issues on 25 Dec 2026. This pull request changes no code.

Email, bell, push and WhatsApp are not here: that work and its setup list are in the notifications
pull request, in `docs/NOTIFICATIONS_HANDOFF.md`.

## How to use this file with Claude

Paste this:

> Read docs/MISSING_FEATURES.md. Start with "Fix before launch", in order. For each item: check it
> is still true in the current code, read the linked issue, ask me if it says "Decision", then build
> it with a test, and tick it here. One branch and one pull request per item.

Rules for Claude:

- **Check first.** Some of these may be fixed by the time you read this. "Not found" below means a search of the app, website and API code found nothing.
- **Don't guess about money.** Items marked Decision need the owner's answer before any code.
- The website and the app must do the same thing. Change both, or say why not.
- This repository is public: no keys, tokens or customer data in code, issues or pull requests.
- Read `frontend-web/AGENTS.md` before writing Next.js code.

## 1. Fix before launch

- [ ] **Galleries can be charged twice in the app** ([#50](https://github.com/Shaurya07dev/GZ-web/issues/50))
  - Now: `aggregator_reserve_screen.dart` line 138 calls `payReservation()`, which opens a Razorpay payment, then `reserve()`, which opens a second one. The website takes one.
  - **Decision:** one payment, like the website? Recommended: yes.
  - Do: remove the first call, then the old wallet and top-up screens if nothing else uses them. Keep the old API route until older app versions are blocked by force update.
  - Done when: a reservation in Razorpay test mode makes exactly one payment.
- [ ] **NFC tag links open the browser instead of the app**
  - Now: the app writes tags with `www.galleryzone.in` (`mobile/lib/core/config.dart`), but `AndroidManifest.xml` and `ios/Runner/Runner.entitlements` accept only `www.galleryzone.art`. The website's `/.well-known/assetlinks.json` and `apple-app-site-association` are live but empty.
  - Do: accept `www.galleryzone.in` in both files. Ask whether any locked tags already carry the `.art` address: a locked tag can't be rewritten, so those links must keep working.
  - Owner: on Vercel set `ANDROID_APP_SHA256_FINGERPRINTS` (the signing key's SHA-256) and `IOS_APP_ID` (`<TeamID>.<bundle id>`).
  - Done when: scanning a tag opens the passport in the app on a real phone.
- [ ] **No Sign in with Apple on iPhone** ([#73](https://github.com/Shaurya07dev/GZ-web/issues/73))
  - Now: the app offers Google sign-in only. Apple's guideline 4.8 makes a rejection likely.
  - **Decision:** add it (needs the Apple Developer account), or remove Google sign-in on iPhone.
- [ ] **Aggregator commission: ₹33 shown, the client expects ₹60** ([#93](https://github.com/Shaurya07dev/GZ-web/issues/93))
  - Now: the website and server take a 2% fee out of the 20% share without showing it. The app doesn't take it, so the app disagrees with what is paid.
  - **Decision:** the client keeps or drops the 2% fee, and whether it applies to cash sales. The issue has the steps for both answers.
- [ ] **Backups and the database plan** ([#71](https://github.com/Shaurya07dev/GZ-web/issues/71))
  - Now: no scheduled backup is set up in the project. The rules file says the project is on Firebase's free plan.
  - Owner: confirm the Blaze plan and set a budget alert. Then set up daily exports and try one restore.

Also open: tighter Firestore rules to deploy ([#84](https://github.com/Shaurya07dev/GZ-web/issues/84)), live checks before real money ([#86](https://github.com/Shaurya07dev/GZ-web/issues/86)), legal wording from the client ([#75](https://github.com/Shaurya07dev/GZ-web/issues/75)).

## 2. Missing from the main features

- [ ] **Failed delivery: the buyer can't act** ([#63](https://github.com/Shaurya07dev/GZ-web/issues/63))
  - Now: the notifications pull request alerts admins. The buyer isn't told and can't pick a new day.
  - Do: a page to confirm the address or choose a day, sent to Shiprocket, and a message that links to it.
- [ ] **Returned and lost parcels** ([#61](https://github.com/Shaurya07dev/GZ-web/issues/61))
  - Now: a refund already cancels the shipment before pickup. After pickup, everything is by hand.
  - Do: admin actions to re-ship, refund or relist a returned piece, and to claim for a lost or damaged one.
  - **Decision:** who pays for a return, and when the buyer is refunded.
- [ ] **Nobody chases late packing or stuck parcels** ([#62](https://github.com/Shaurya07dev/GZ-web/issues/62))
  - Do: one admin screen listing late orders, plus timed reminders.
- [ ] **Coupons in the app** ([#74](https://github.com/Shaurya07dev/GZ-web/issues/74))
  - Now: website checkout only. `POST /v1/coupons/apply` exists, so this is mostly app work.
- [ ] **KYC document upload** ([#88](https://github.com/Shaurya07dev/GZ-web/issues/88))
  - Now: the API exists (`POST /v1/kyc/documents`), but no website, app or admin screen uses it.
- [ ] **Change password in settings**
  - Now: people have to sign out and use "Forgot password".
  - Do: ask for the current password, set the new one, and sign out other devices.
- [ ] **Two-step login for admins**
  - Now: the API can require it (`ADMIN_MFA_REQUIRED`), but the admin sign-in page can't ask for the code. Turning it on today locks every admin out.
- [ ] **Bounced emails**
  - Now: nobody hears when a customer's address doesn't work.
  - Do: receive Resend's bounce and complaint events, check their signature, and show them to admins.

## 3. Good to have

None of these was found in the code, unless it says so.

- [ ] **Share an artwork** to WhatsApp or Instagram, from the artwork page in the app and website. Only the certificate, the tag link and transfer links can be shared or copied today.
- [ ] **New work from artists people follow.** The follow button exists but sends nothing. Use the notification system, and let people turn it off.
- [ ] **Wishlist alerts** when a saved piece drops in price or sells.
- [ ] **Visitor tracking,** to see where buyers leave. Needs a tool to be chosen and the privacy policy updated.
- [ ] **App crash reports.** The website has Sentry; the app has nothing.
- [ ] **Fingerprint or face lock** for the app.
- [ ] **Recently viewed** artworks.
- [ ] **Saved searches,** with an alert when something matches.
- [ ] **Artwork videos.**
- [ ] **See it on your wall** with the phone camera. The largest item here.
- [ ] **Ask for a Play Store or App Store rating** after a delivery.
- [ ] **Hindi and other languages.** Every screen's words must be moved out of the code first.
- [ ] **Refer a friend, and gift cards.** Both involve money rules. **Decision** needed first.

## Suggested order

1. Double payment and NFC links.
2. Apple sign-in, coupons in the app, change password.
3. Failed delivery for buyers, then returned parcels.
4. Share button, follow and wishlist alerts, crash reports.
5. The rest, as the client chooses.

## Already there (don't rebuild)

Wishlist, search and filters, invoices, certificates, NFC passport, help assistant, support, order
tracking, account deletion, force update, and dark mode.
