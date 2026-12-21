# Production readiness checklist — Oeuvre mobile + .art + .in

Walked top-to-bottom, nothing is "assumed to work." Every item here
either has to pass on a real device before customer launch, or carry
a documented fallback that the user won't be blocked by.

**Legend**: ☐ to check · ✅ passed · ⚠️ passed with caveat · ❌ broken

---

## 0. Infrastructure must be live

Nothing below can be tested until these are green.

- ☐ **Firebase Auth** — Google provider **Enabled** at
  console.firebase.google.com → galleryzone-prod → Auth → Sign-in method
- ☐ **Firebase Authorized domains** include `galleryzone.in`,
  `www.galleryzone.in`, `galleryzone.art`, `www.galleryzone.art`,
  `localhost`, `galleryzone-prod.firebaseapp.com`
- ☐ **Google Cloud OAuth redirect URI**
  `https://galleryzone-prod.firebaseapp.com/__/auth/handler` is in the
  Web OAuth client's authorized redirect URIs
- ☐ **Google Cloud OAuth consent screen** published (not Testing)
- ☐ **CORS_ORIGINS** on Railway includes both galleryzone.in and
  galleryzone.art
- ☐ **Firestore indexes** deployed:
  `cd backend && npx firebase-tools deploy --only firestore:indexes --project galleryzone-prod`
- ☐ **Razorpay webhook** registered to
  `https://<railway-api>/v1/payments/razorpay/webhook`, events:
  `payment.captured`, `order.paid`
- ☐ **RazorpayX webhook** (if automation enabled) registered to
  `https://<railway-api>/v1/payments/razorpayx/webhook`, events:
  `payout.processed`, `payout.reversed`, `payout.failed`,
  `payout.rejected`
- ☐ Env vars present on Railway:
  - `FIREBASE_PROJECT_ID`, `GCP_PROJECT_ID`
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  - `RAZORPAYX_KEY_ID`, `RAZORPAYX_KEY_SECRET`,
    `RAZORPAYX_ACCOUNT_NUMBER`, `RAZORPAYX_WEBHOOK_SECRET`
  - `FINANCIAL_ENC_KEY`
  - `S3_*` (bucket, region, endpoint, access key, secret key)
  - `CORS_ORIGINS` including both production origins
  - `PUBLIC_SITE_URL=https://www.galleryzone.in`
  - `PUBLIC_OEUVRE_SITE_URL=https://galleryzone.art`
  - `SENDGRID_API_KEY` (or whichever mail provider)

---

## 1. Mobile app — authentication

Test on a real device (iOS AND Android separately where noted).
Sign-out between each sub-test.

### 1.1 Account creation

- ☐ **Email + password sign-up** — form validates:
  - empty email → form won't submit
  - invalid email → "not a valid email"
  - password < 8 chars → "at least 8 characters"
  - weak password → server rejects with a readable message
  - already-registered email → "already exists, sign in instead"
  - network down → "offline, check your connection"
- ☐ **Email verification link** — email arrives within 60s; link opens
  the app via deep link; email verified state shown; verification
  cannot be re-used (replay refused with user-safe message)
- ☐ **Google sign-up (Android)** — chooser → account pick →
  lands on role selection if first time → dashboard
- ☐ **Google sign-up (iOS)** — same flow; URL schemes correct
  (test that the `REVERSED_CLIENT_ID` from `GoogleService-Info.plist`
  matches Info.plist CFBundleURLSchemes)

### 1.2 Sign-in

- ☐ Email + password — correct credentials land on last role's home
- ☐ Email + password — wrong password → "invalid email or password"
  (not the stock Firebase string)
- ☐ Rate limiting — 5 wrong passwords in 30s should surface
  "too many attempts" not `auth/too-many-requests`
- ☐ Google — one-tap sign-in on second visit (no chooser)
- ☐ Multi-role user (customer + oeuvre) — role picker appears,
  each choice takes them to the right surface

### 1.3 Session lifecycle

- ☐ Token refresh — leave the app in background for > 1 hour, resume,
  next API call should succeed without a sign-in prompt
- ☐ Revoked session — admin disables user on backend →
  next /v1/auth/me returns 401 → app signs out and lands on login with
  "your session has ended" notice
- ☐ Sign out — clears local token, next launch opens login screen
- ☐ Account deletion — request flow completes → account enters
  "pending deletion" state for 30 days → login refused with clear
  message during that window

---

## 2. Mobile app — collector (customer) role

### 2.1 Discover

- ☐ Marketplace home loads; artworks render with images; infinite scroll
- ☐ Filter by medium/price/artist works; URL params persist across tab
- ☐ Search surfaces artworks; empty results shows friendly empty-state

### 2.2 Buy an artwork

- ☐ Artwork detail page shows: hero image, carousel, price breakdown
  (incl GST), artist info, provenance
- ☐ "Buy now" → delivery address picker → quote re-reads on address
  change → Razorpay sheet opens
- ☐ Payment success → order confirmation → email receipt
- ☐ Payment cancel → return to detail, nothing charged, UI reflects it
- ☐ Payment failed → clear error (not generic), nothing charged
- ☐ Order appears under "My orders" immediately

### 2.3 Wishlist

- ☐ Heart on an artwork → added; visible under /wishlist
- ☐ Heart again → removed
- ☐ Works offline → changes sync on reconnect

### 2.4 Addresses

- ☐ Add address (India) — pincode validates, state auto-fills, phone
  validates (10 digits or +91 prefix)
- ☐ Address available in checkout immediately
- ☐ Edit, delete — both work; default address can't be deleted while
  other actions depend on it

---

## 3. Mobile app — artist role

### 3.1 KYC + profile

- ☐ Profile edit — name, bio, photo (uploads via presigned PUT)
- ☐ Bank account add — account number encrypted, masked tail shown
- ☐ Change bank — payoutStatus resets to "submitted"; RazorpayX
  fund account id cleared on profile doc
- ☐ Aadhaar / PAN submission accepted; admin queue shows row
- ☐ After admin approval, dashboard shows "KYC approved" state and
  Listing tab unblocks

### 3.2 Upload an artwork

- ☐ Upload form — title, description, dimensions, medium, year,
  category, inventory type (single/edition)
- ☐ Image upload — up to 8 images, 10 MB each, JPEG/PNG/WebP;
  presigned PUT path; retries once if the network drops mid-upload
- ☐ Submit for review → status: pending_approval
- ☐ Admin approve → marketplace status → user gets email

### 3.3 Earnings + withdrawal (.in artist)

- ☐ Settlements page shows every sale with net payable
- ☐ Request withdrawal — validates min (₹1000), available balance
- ☐ Admin approves → ledger discharges → email sent with UTR

### 3.4 COA + NFC

- ☐ Issue COA for a sold artwork — PDF generates; download works
- ☐ Link NFC tag (Android) — tag poll → write → verify → record
- ☐ Lock NFC — after link, lock button appears; lock persists; a
  second lock attempt no-ops silently

---

## 4. Mobile app — aggregator role

### 4.1 Reservation

- ☐ Reserve artwork — wallet balance checked, advance held, delivery
  deposit held
- ☐ Insufficient wallet → clear error with "top up to Rs X"
- ☐ Reservation shown in Holdings; advance + deposit on wallet page
- ☐ Reservation expires at end of month if not finalized → funds
  released back to wallet

### 4.2 Sale at aggregator

- ☐ Record cash sale — commission auto-calculated
- ☐ Remittance to platform — Razorpay flow completes
- ☐ Artist payable, aggregator commission, platform margin all post
  to the right ledger accounts

### 4.3 Shipping + logistics

- ☐ Shiprocket shipment booking — labels print; pickup window shows
- ☐ Manual AWB entry fallback when ShipRocket errors
- ☐ Tracking updates render on buyer's /orders page

### 4.4 Commission invoice

- ☐ Monthly commission invoice generates with the right line items
- ☐ Commission slab (10% / 7.5% / 5%) correct based on cumulative
  lifetime pre-GST sales
- ☐ Next-month slab cutover works at month boundary

---

## 5. Mobile app — Oeuvre role

### 5.1 Enable Oeuvre on existing account

- ☐ New /oeuvre dashboard — "oeuvre_not_enabled" → explicit Enable
  button → one call to /v2/oeuvre/enable → dashboard renders

### 5.2 Register artwork

- ☐ Add artwork form — title + artist + medium + dimensions + year +
  acquired note; required-field validation
- ☐ Form saves as draft; redirects to detail
- ☐ Review banner shows "Fee payment pending"
- ☐ Fee: Razorpay flow opens, ₹100 (IN) or $5 (RoW) via phone prefix
- ☐ Fee verify refreshes artwork; review banner shows "Submit for
  review" button

### 5.3 Photo upload

- ☐ Camera: shoots photo → appears in carousel
- ☐ Gallery: picks photo → appears in carousel
- ☐ 8-photo cap enforced client-side AND server-side
- ☐ > 10 MB photo refused client-side with "resize and try again"
- ☐ Button disabled during upload

### 5.4 Submit for review

- ☐ Submit button only enabled when: fee paid + title + artist name
  + ≥ 1 photo
- ☐ After submit: status "In review" banner; owner gets email;
  admin inbox gets "pending review" email
- ☐ Admin approve → owner email → "Approved" banner
- ☐ Admin reject with reason → owner email with reason → "Needs
  changes" banner → form editable again

### 5.5 NFC link (Android)

- ☐ nfcAvailableProvider returns true
- ☐ Tag poll succeeds; writes passport URL; confirms link
- ☐ Lock button appears after link; lock persists

### 5.6 NFC link (iOS, pre-entitlement)

- ☐ nfcAvailableProvider returns false
- ☐ Fallback web-app pointer shown with URL + "Open web app" button
- ☐ Deep link opens galleryzone.art/oeuvre/<id> correctly

### 5.7 Transfer

- ☐ Initiate: recipient email required, price required, 5% split
  preview shows correct 2% artist / 3% platform
- ☐ Submit → lands on pay-fee screen
- ☐ Razorpay flow: completes the sender's fee payment
- ☐ Server-side webhook OR verify call flips row to "paid"
- ☐ Recipient gets email NOW (not before fee) with accept link
- ☐ Recipient opens app → sees pending incoming transfer → Accept
  → ownership shifts → passport reflects new owner
- ☐ Rejection: recipient taps Reject → reason dialog → submit →
  ownership stays with sender → sender gets email with reason
- ☐ Sender cancel (while fee unpaid): button active → row cancelled
- ☐ Sender cancel (fee paid): button disabled, inline explanation
- ☐ 30-day expiry: pending unpaid transfer → sweep flips to expired
  → both parties get emails (if recipient had account)

### 5.8 Earnings + payout

- ☐ Earnings page shows: balance (gross), pending debit, available
  amount, min withdrawal
- ☐ Bank account missing → nudge card with link to profile
- ☐ Request payout: validates min + max + bank on profile
- ☐ Admin approves (RazorpayX configured):
  - Row moves to "processing"
  - RazorpayX payout created; providerPayoutId stored
  - Webhook arrives → row moves to "completed" with UTR → artist
    email with UTR
- ☐ Admin approves (RazorpayX NOT configured):
  - Row moves straight to "completed" (legacy manual mode)
  - Email mentions admin will transfer manually
- ☐ RazorpayX failure (invalid IFSC, insufficient balance, bank
  bounce):
  - Row moves to "failed" with reason
  - Ledger auto-reverses (balance restored)
  - Artist email mentions reason + "retry after checking profile"
  - Admin UI shows Retry button
- ☐ Retry from admin: row back to pending, approve re-runs cleanly

### 5.9 Profile + bank

- ☐ Mobile profile page loads full name, phone, bank info
- ☐ Bank change — account number masked after save; confirmation
  field catches typos; IFSC regex validates
- ☐ Old RazorpayX fund account id cleared on bank change
- ☐ Name update propagates to passport (next refresh)

---

## 6. Admin console — .in surface

### 6.1 Admin sign-in

- ☐ Email + password sign-in only (no Google for admin)
- ☐ /v1/auth/me returns role: "admin" → admin shell loads
- ☐ Non-admin trying /admin → 403 → bounce to their own home

### 6.2 Queues

- ☐ Artwork review queue: filter, bulk approve, bulk reject
- ☐ KYC queue: Aadhaar/PAN preview, approve/reject with note
- ☐ GST queue: GSTIN validation, approve/reject
- ☐ Payout queue (.in): approve → ledger posts, mark paid once
  admin does the bank transfer by hand
- ☐ Deactivation requests queue

### 6.3 Oeuvre admin

- ☐ Users page: list all with oeuvre role, stats, newest first
- ☐ Artworks page: review column shows pending-review count; approve
  / reject / mark commission actions work
- ☐ Transfers page: status + fee columns, filter by fee-paid state
- ☐ Settlements page: ledger per captured resale fee, artist
  liability totals grouped
- ☐ Payouts page (/admin/oeuvre/withdrawals):
  - pending rows have Approve + Reject actions
  - processing rows show stale warning after 6h
  - failed rows show Retry button
  - detail dialog shows RazorpayX payout id + UTR + failure reason
  - summary cards show pending + stale counts

### 6.4 Reports

- ☐ Monthly reports (artist, aggregator, platform) generate; PDF
  downloads; GSTR-ready format

---

## 7. .art website — flows

### 7.1 Marketing

- ☐ Landing page renders; hero copy + CTA
- ☐ Sign-in link → /sign-in; sign-up link → /sign-up
- ☐ Signed-in user visiting / → redirect to /oeuvre

### 7.2 Authentication

- ☐ Email + password sign-up → account + profile created → dashboard
- ☐ Email + password sign-in → dashboard
- ☐ Google sign-in: popup opens, account chosen, closes, dashboard
  loads. This is the regression we fixed in `02e71a3` + `12731fe`.
- ☐ Forgot password → email arrives → reset link works

### 7.3 Dashboard

- ☐ First-time visit: /oeuvre/enable call fires automatically,
  dashboard renders with empty state
- ☐ Add first artwork → appears in grid

### 7.4 Artwork detail

- ☐ Fee payment via Razorpay (same flow as mobile)
- ☐ Edit metadata before submission
- ☐ Submit for review
- ☐ Admin approval → status banner updates
- ☐ Rejection → reason surfaced + resubmit path

### 7.5 NFC link (web — Android browser)

- ☐ Web NFC available: writes tag directly from the browser
- ☐ Not available: falls back to "download Chrome on an Android phone"

### 7.6 Transfer flow

- ☐ Initiate with price + email → Razorpay fee payment
- ☐ Recipient email + accept flow (same as mobile)
- ☐ Public passport URL works after approval
- ☐ Display card prints correctly (/verify/oeuvre/<passportId>)

### 7.7 Earnings + payout

- ☐ Earnings page shows balance + history
- ☐ Request payout flow (same as mobile)
- ☐ Email notifications arrive at each state transition

### 7.8 Profile

- ☐ Name + phone edit
- ☐ Bank account edit (masked after save, confirmation catches typos)
- ☐ Bank change clears RazorpayX fund account id

---

## 8. Cross-surface

### 8.1 Emails

- ☐ All transactional emails arrive within 60s
- ☐ All go through SendGrid (or configured provider)
- ☐ SPF + DKIM pass for @galleryzone.art (and @galleryzone.in)
- ☐ Reply-to goes to support@galleryzone.in
- ☐ Unsubscribe link in marketing emails (not transactional)

### 8.2 Observability

- ☐ Sentry capturing exceptions on all three surfaces (iOS Flutter,
  Android Flutter, .in web, .art web, Railway backend)
- ☐ Request-id header on every API response (for user support)
- ☐ Audit log entries for: artwork approvals, KYC decisions, payout
  decisions, NFC unlinks, admin bulk actions

### 8.3 Performance

- ☐ Marketplace home loads in < 2s on 4G
- ☐ Image thumbnails served through CDN (or storage origin with
  far-future cache)
- ☐ Bundle sizes: < 300 KB first-load JS on each public route

### 8.4 Security

- ☐ CSP headers include all third parties used
- ☐ HSTS header present
- ☐ CORP = cross-origin for images; same-origin for the API JSON
- ☐ Rate limits: 5 sign-in attempts/5min, 20 transfer initiations/hr
- ☐ Firestore rules deny all client reads/writes (server-only)

### 8.5 Disaster scenarios

- ☐ Razorpay down: new orders refused with "temporarily unavailable";
  existing orders don't break
- ☐ RazorpayX down: Oeuvre payouts refused; marketplace flows
  unaffected
- ☐ Firestore slow: reads > 10s show loading state; no infinite spinners
- ☐ Firebase Auth down: sign-in refused with clear message; already-
  signed-in sessions continue working via cached ID token

---

## How to run this

Create a Sheet or Notion with one tab per section. Each row = one
checkbox. Assign an owner (QA engineer or founder) per section. Test
on:
  - iPhone 14 (iOS 17 and 18)
  - Pixel 7 (Android 14)
  - MacBook Safari + Chrome
  - Windows Edge + Chrome

For any ☐ that flips to ❌, create a ticket with:
  - What you did
  - What you expected
  - What happened (screenshot or screen recording)
  - Browser/device/OS + app version

Don't launch with any ❌. Launch with ⚠️ only if the caveat has a
user-visible workaround and a ticket to fix soon.
