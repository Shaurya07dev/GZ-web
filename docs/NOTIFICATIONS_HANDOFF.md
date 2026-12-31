# Notifications handoff: what is done, and what is left to switch on

For the person taking over, and for their Claude. Written 25 Dec 2026.

**The code is finished. What is left is accounts, keys, two decisions and a phone test.**
[NOTIFICATIONS.md](NOTIFICATIONS.md) has the rules and every message. Features the app still
lacks are in [MISSING_FEATURES.md](MISSING_FEATURES.md).

## How to use this file with Claude

Paste this:

> Read docs/NOTIFICATIONS_HANDOFF.md and docs/NOTIFICATIONS.md. Go through "What is left" in
> order. For each step, tell me exactly what to click or which value to set, wait until I say it is
> done, then check it yourself where you can. Tick the box in the file when it is confirmed.

Rules for Claude:

- **Never ask for a key, token or password in the chat, and never commit one.** This repository is
  public. Values go in Railway (API), Vercel (website) or the git-ignored `.env` at the repo root.
- Don't set `WHATSAPP_UPDATES=true` until `--status` says every template is approved.
- Don't guess the two decisions below. Ask.
- Don't send a test message to anyone except a person who agreed to receive it.

## What is done

- 103 listed messages by email; 83 of them also go on WhatsApp (80 templates). The bell and push carry them too, except one-time codes, links and the contact-form reply.
- New messages: WhatsApp welcome once the phone is confirmed, password changed, setup reminders (day 2 and day 7), checks received, out for delivery, delivery problems (to admins), payment-due reminders, weekly digest, and more.
- WhatsApp: a queue that sends each message once, consent, and STOP / START replies.
- Push: sound, vibration and a banner, also while the app is open. Silent mode and Do Not Disturb win.
- Fixed: Android push had no Firebase settings, preferences were not saved, sign-out left the phone linked to the old account, admin broadcasts were never pushed, and an email confirmation link was copied into the in-app inbox.

**Tested:** all backend checks, 111 database tests, 203 website browser tests, 837 app tests, and an
Android debug build.

**Not tested:** no real WhatsApp message or push has been sent. Nobody has seen or heard one on a
real phone. The iPhone app has not been built.

## What is left

### 1. Decisions

- [ ] **iPhone app ID.** Xcode uses `in.galleryzone.app`; the Firebase file is for `com.galleryzone.app`. They must match. Suggested: `com.galleryzone.app`, which Android already uses. If the app is already registered with Apple, keep that ID.
  - *Claude, for `com.galleryzone.app`:* change `PRODUCT_BUNDLE_IDENTIFIER` in `mobile/ios/Runner.xcodeproj/project.pbxproj` (the app and `RunnerTests`).
  - *Claude, for `in.galleryzone.app`:* the owner registers it in Firebase; replace `mobile/ios/Runner/GoogleService-Info.plist`.
  - Then search `mobile/ios` for the old ID, including the Google sign-in URL scheme in `Info.plist`.
- [ ] **When to go live.** Emails, in-app messages and pushes start as soon as this is deployed. To hold back the timed reminders, set `REMINDER_SWEEP=false` first.

### 2. WhatsApp (start here: Meta has to review the messages)

Owner, in Meta Business:

- [ ] The business is verified and a payment method is added. Meta charges per message.
- [ ] A permanent System User token with `whatsapp_business_messaging` and `whatsapp_business_management`: `WHATSAPP_ACCESS_TOKEN`
- [ ] `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_BUSINESS_ACCOUNT_ID`
- [ ] App settings > Basic > App Secret: `WHATSAPP_APP_SECRET`
- [ ] The approved login-code template's name: `WHATSAPP_OTP_TEMPLATE_NAME`. If phone codes already arrive on WhatsApp, this is done.

Claude, from `backend/`:

- [ ] **Check `PUBLIC_SITE_URL=https://www.galleryzone.in` and `PUBLIC_OEUVRE_SITE_URL=https://galleryzone.art` in the root `.env` first.** The button address is fixed when Meta approves a template, and an older `.env` may still say `galleryzone.art`.
- [ ] `npm run whatsapp:templates` prints the templates and sends nothing. Have the owner read them.
- [ ] `npm run whatsapp:templates -- --submit` sends them to Meta.
- [ ] `npm run whatsapp:templates -- --status` shows the decisions. If one is rejected, reword it in `apps/api/src/mail/whatsapp-messages.ts`, then run `npm run docs:notifications` and `npm run check:whatsapp`. `--submit` skips names Meta already has, so edit a rejected template in Meta's WhatsApp Manager with the same new words.

Once this code is deployed:

- [ ] Set `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (any long random text) and `WHATSAPP_APP_SECRET` on Railway.
- [ ] Meta app > WhatsApp > Configuration: URL `https://<api address>/v1/whatsapp/webhook`, the same verify token, and the `messages` field ticked.
- [ ] All templates approved: set `WHATSAPP_UPDATES=true` on Railway.
- [ ] Test: confirm a phone number and get the welcome. Reply STOP and check that "WhatsApp updates" turns off. Reply START.

### 3. Push notifications

- [ ] **Browser.** Firebase > Project settings > Cloud Messaging > Web Push certificates > generate a key pair. On Vercel set `NEXT_PUBLIC_FIREBASE_VAPID_KEY` and `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, then redeploy.
- [ ] **iPhone.** Apple Developer: switch on Push Notifications for the app ID and create an APNs key (.p8). Upload it in Firebase > Cloud Messaging with its Key ID and the Team ID.
- [ ] **iPhone build.** Needs a Mac or a cloud build service.
- [ ] **Server.** The API on Railway needs its Firebase service account (`FIREBASE_SERVICE_ACCOUNT_JSON`). Sign-in already depends on it, so it should be there.

### 4. Email

The DNS records for `galleryzone.in` (Resend's key, DMARC, and a Zoho mailbox) were in place on
25 Dec 2026. [EMAIL_GO_LIVE.md](EMAIL_GO_LIVE.md) was written for the old address, `galleryzone.art`:
where the two differ, use the values here.

- [ ] Resend shows `galleryzone.in` as Verified.
- [ ] A paid Resend plan. The free one stops at 100 emails a day, and one order can use about 9.
- [ ] Railway has `RESEND_API_KEY`, `EMAIL_FROM=GalleryZone <hello@galleryzone.in>`, `PUBLIC_SITE_URL=https://www.galleryzone.in` and `PUBLIC_OEUVRE_SITE_URL=https://galleryzone.art`.
- [ ] `EMAIL_REPLY_TO` is a mailbox that someone reads.
- [ ] Test, from `backend/`: `npm run email:send-sample -- <your address> --all`

### 5. Phone test (Android)

Build with `flutter build apk --debug` in `mobile/`. If Kotlin fails with "Could not close incremental
caches" (project and packages on different Windows drives), run this in `mobile/android` instead:
`./gradlew :app:assembleDebug -Pkotlin.incremental=false`

Sign in, allow notifications, then trigger real ones (for example, submit an artwork). Try a Xiaomi
or Oppo phone too, because those brands limit notifications.

- [ ] App open: banner, sound, vibration, and the bell updates.
- [ ] App closed: the same.
- [ ] Phone on vibrate: vibrates only. On silent: no sound.
- [ ] Tapping one opens the right page, with the app open and closed.
- [ ] After signing out, that phone gets nothing.

### 6. Android release (Play Store)

- [ ] The Play upload key and its passwords in `mobile/android/key.properties` (copy `key.properties.example`; never commit it). Release builds refuse to run without it.
- [ ] Add the SHA-1 and SHA-256 fingerprints of the upload key and of Play's own signing key in Firebase, or Google sign-in fails for Play installs (#73).

## Order of work

1. Get the WhatsApp keys, submit the templates, and wait for Meta.
2. Decide the iPhone app ID and fix it.
3. Merge #98 and deploy.
4. Set the Railway and Vercel values, and connect the webhook.
5. Test all four channels with one real account.
6. When Meta has approved everything, set `WHATSAPP_UPDATES=true`.

To stop: `WHATSAPP_UPDATES=false` stops the updates and keeps login codes. `REMINDER_SWEEP=false`
stops the timed messages.

## Where the code is

| What | File |
| --- | --- |
| Who gets what, on all channels | `backend/apps/api/src/mail/emails.ts` |
| Email words | `backend/apps/api/src/mail/templates.ts` |
| WhatsApp words | `backend/apps/api/src/mail/whatsapp-messages.ts` |
| Push | `backend/apps/api/src/mail/push.ts` |
| WhatsApp queue, STOP / START | `backend/packages/db/src/whatsapp-outbox.ts`, `backend/apps/api/src/sms/` |
| Timed reminders | `backend/apps/api/src/reminders.ts`, `backend/packages/db/src/reminders.ts` |
| Browser push | `frontend-web/lib/browser-push.ts`, `frontend-web/public/gz-push-sw.js` |
| App push | `mobile/lib/core/push/`, `MainActivity.kt` |

Checks: `npm run check` and `npm run test:emulator` in `backend/`; `npm run test:smoke` and
`npm run test:functional` in `frontend-web/`; `flutter analyze` and `flutter test` in `mobile/`.
