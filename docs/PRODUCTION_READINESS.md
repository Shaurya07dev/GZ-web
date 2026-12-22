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

## 7. .art website — flows (surface-level)

Smoke tests that one QA engineer should walk in 20 min.
**For the full page-by-page audit (CSP, auth edge cases, payment lag,
NFC fallback, passport, print), see §9 below.**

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

## 9. .art website — full page-by-page audit

Every `.tsx` under `frontend-art/app/` by name, in the order a real
user hits them. Each page gets: visible checks (what a tester clicks),
network checks (what the DevTools Network tab must show), and failure
modes (what breaks in prod if this ships wrong). Walk on 3 devices
minimum: desktop Chrome, iOS Safari, Android Chrome — NFC is only
Android Chrome, Razorpay UPI apps are only on phones.

### 9.0 Pre-flight (DevTools open)

- ☐ Landing page loads with **zero CSP violations** in the console.
  If the console shows any `Refused to load ... because it violates
  Content Security Policy`, STOP — that origin is missing from
  `frontend-art/next.config.ts` and real users will see a silent
  auth or payment failure. Known required origins:
  - `https://api.razorpay.com`
  - `https://checkout.razorpay.com`
  - `https://*.firebaseapp.com`
  - `https://accounts.google.com`
  - `https://apis.google.com` (the gapi loader — not `*.googleapis.com`)
  - `https://*.gstatic.com`
- ☐ Firebase Auth project resolves to `galleryzone-prod`, not an
  emulator. `/sign-in` page should post to the real identitytoolkit.
- ☐ `NEXT_PUBLIC_API_URL` on Vercel points at the Railway prod API
  (not localhost, not a preview).
- ☐ `NEXT_PUBLIC_SITE_URL` = `https://galleryzone.art` so OG/metadata
  URLs resolve correctly.
- ☐ Fonts load (Playfair + Inter + GZ Wordmark) — no FOUT on first
  paint.

### 9.1 Landing (`app/page.tsx`)

- ☐ Hero wordmark ("Oeuvre") renders in the custom GZ Wordmark font.
  If it falls back to Playfair the `.ttf` is missing from
  `app/fonts/GZWordmark-Medium.ttf`.
- ☐ Signed-out hero CTAs read "Create your archive" + "How it works".
- ☐ Signed-in hero CTAs read "Open your collection" + "Add a piece".
- ☐ "Three steps, one minute each" band renders three cards.
- ☐ "What a scan reveals" closing band has centered copy + single CTA.
- ☐ Footer shows "Part of galleryzone.in".
- ☐ `<link rel="icon">` loads.

Network: no 500s, no CORS errors, exactly one call to
`/v1/me/profile` once signed in (auth-aware hero needs it).

### 9.2 Sign-in (`app/sign-in/page.tsx`)

- ☐ Email + password → dashboard.
- ☐ Google: popup opens on **apex domain** (not a Vercel preview).
  If on a preview URL, verify the preview is added as Firebase
  authorised domain OR the popup will fail with `auth/unauthorized-domain`.
- ☐ Wrong password → friendly error ("Incorrect password"), not
  `auth/wrong-password`.
- ☐ Unknown email → friendly error, not raw Firebase string.
- ☐ Rate limit (too many wrong attempts) → friendly message.
- ☐ Forgot-password link navigates.

Failure mode: if `auth/internal-error` surfaces, open DevTools and
check Console for the exact blocked origin → add it to CSP.

### 9.3 Sign-up (`app/sign-up/page.tsx`)

- ☐ Email + password + confirm → account created → dashboard.
- ☐ Password <8 chars → inline error, no submit.
- ☐ Password mismatch → inline error, no submit.
- ☐ Duplicate email → friendly error, not raw Firebase.
- ☐ Google signup first-time → `/v1/oeuvre/enable` POST fires in
  the Network tab; dashboard shows empty state with "Add your
  first piece" CTA.

Backend check: new user doc visible under Firestore `users/` with
the role array including `"oeuvre"`.

### 9.4 Forgot password (`app/forgot-password/page.tsx`)

- ☐ Unknown email → generic "if an account exists" message (we
  don't leak account existence).
- ☐ Real email → Firebase reset mail arrives.
- ☐ Reset link opens → set new password → sign in with it.
- ☐ Reset link opened a second time → "link already used / expired".

### 9.5 Dashboard — Oeuvre (`app/oeuvre/page.tsx`)

- ☐ Signed-out visit redirects to `/sign-in`.
- ☐ First-ever signed-in visit: `/v1/oeuvre/enable` fires silently;
  dashboard shows "Your collection" with empty state.
- ☐ Returning user: grid shows artworks newest-first.
- ☐ "Welcome back, {firstName}" uses the sign-in's display name.
- ☐ Stats row ("Pieces / NFC-linked / Incoming transfers / Outgoing")
  counts match what's actually in the grid.
- ☐ Earnings strip appears only when `balancePaise > 0` and links
  to `/oeuvre/earnings`.
- ☐ Incoming-transfer card-highlight appears only when there IS one.
- ☐ Each tile renders cover image via `oeuvrePhotoUrl` (not a broken
  image).
- ☐ "Add a piece" button pins top-right on wide screens.
- ☐ Tapping a tile → artwork detail.

Failure mode: if the stats row shows 0 pieces but tiles render,
the `/v1/oeuvre/artworks` and `/v1/oeuvre/transfers` queries are
returning different shapes — check `useQuery` keys.

### 9.6 New artwork (`app/oeuvre/new/page.tsx`)

- ☐ All fields validated (title >=2 chars, year 0..CURRENT_YEAR+1).
- ☐ Submit creates a draft (`/v1/oeuvre/artworks` POST → 201) and
  routes to `/oeuvre/<artworkId>`.
- ☐ If user's Oeuvre role wasn't enabled (edge case: admin removed
  it), submit calls `/v1/oeuvre/enable` then retries once.
- ☐ Blank artist name → draft saves, but "Submit for review"
  stays disabled on the detail page until artist name is set.

### 9.7 Artwork detail (`app/oeuvre/[artworkId]/page.tsx`)

- ☐ Status banner matches server state (draft / in-review /
  approved / rejected). Variant classes match
  `.status-banner--{approved,review,rejected,draft}`.
- ☐ Fee pre-submission checklist: fee step shows "Pay ₹XXX" when
  unpaid, ticks when paid.
- ☐ Photo grid: first photo is cover, badge visible on it.
- ☐ Empty photo state: "No photos yet" with upload CTA.
- ☐ Upload: tap upload → file picker → image appears in grid.
- ☐ Rejection banner surfaces the admin's `rejectReason`.
- ☐ "Submit for review" disabled while fee unpaid OR artist name
  blank. Enabled when both present.
- ☐ "Link NFC tag" button visible only when `reviewStatus ===
  approved` AND `hasNfc === false`.
- ☐ "Start a transfer" button visible only when
  `reviewStatus === approved` AND `hasNfc === true`.
- ☐ NFC code chip renders the 14-char tag uid when linked.
- ☐ "Delete" / "Cancel transfer" / "Resubmit" buttons gated by state.
- ☐ Description renders in prose, preserves line breaks.

Network: on rejection → resubmit, `/v1/oeuvre/artworks/:id/submit`
returns 200 and banner flips to "In review" without a page refresh.

### 9.8 Fee payment (`app/oeuvre/[artworkId]/pay-fee/page.tsx` path
via the artwork detail → inline Razorpay)

- ☐ Opens Razorpay checkout with amount = `100 + 18% GST = ₹118`
  for Indian users (`currency: "INR"`).
- ☐ UPI tap → captures on Razorpay → **does not bounce back to
  the artwork detail with "Payment cancelled"**. This is the race
  fixed in commit `bc33baf` — verify loops on `processing: true`
  for up to ~20s before giving up.
- ☐ Card payment → captures → fee banner flips to "paid".
- ☐ Dismissing Razorpay modal without paying → artwork detail
  shows the pay button again, no "Payment cancelled" false
  negative.
- ☐ Rapid double-click on "Pay fee" does NOT create two Razorpay
  orders (idempotency on `/v2/oeuvre/artworks/:id/fee/intent`).

### 9.9 NFC link (`app/oeuvre/[artworkId]/link-nfc/page.tsx`)

- ☐ **Android Chrome**: `NDEFReader` detected → "Start NFC scan"
  button enabled → tap NTAG → `/v1/oeuvre/artworks/:id/nfc-link`
  POSTs → banner flips to "NFC linked".
- ☐ **iOS Safari / desktop**: `NDEFReader` NOT detected → shows
  fallback card "This browser can't read NFC tags" with guidance
  to use Android Chrome or the mobile app.
- ☐ Scan without a tag within 30s → times out with recoverable error.
- ☐ Tag already linked to another artwork → server returns
  `409 tag_in_use` → friendly message, button re-enabled.

### 9.10 Transfer initiate (`app/oeuvre/[artworkId]/transfer/page.tsx`)

- ☐ Price field in rupees; backend converts to paise.
- ☐ Recipient email + optional phone; email valid required.
- ☐ 5% fee breakdown renders:
  - "Transfer price" = entered amount
  - "You pay (5%)" = 5% of entered amount
  - "Artist royalty (2%)" + "Platform (3%)" = split
- ☐ Submit → routes to `/oeuvre/transfers/<transferId>/pay-fee`.
- ☐ Non-current-owner tries to initiate → 403 from server, friendly
  surface on client.

### 9.11 Transfer pay-fee (`app/oeuvre/transfers/[transferId]/pay-fee/page.tsx`)

- ☐ Opens Razorpay with the 5% fee from the intent.
- ☐ Successful capture → routes back to `/oeuvre/transfers/:id`
  without false "order id mismatch" error. This is the second
  race fixed in `bc33baf` — `recordOeuvreTransferFeeOrder` is
  now check-and-set + client polls on `{processing: true}`.
- ☐ Status chip "Transfer fee (paid)" renders in gold.
- ☐ Sender can no longer cancel after fee paid.
- ☐ Recipient's "Accept transfer" button becomes enabled on their
  side (open in a second signed-in window).
- ☐ Already-paid transfer visited again → "Already paid" card,
  no re-charge.

### 9.12 Transfer decide (`app/oeuvre/transfers/[transferId]/page.tsx`)

- ☐ As sender, pending: shows "Cancel transfer" button; disabled
  after fee paid (sender locked out at that point).
- ☐ As sender, fee paid + pending: shows "fee paid, waiting for
  recipient" copy.
- ☐ As recipient, pending (fee unpaid): shows "Waiting for the
  sender to pay the 5% transfer fee".
- ☐ As recipient, pending (fee paid): Accept / Reject visible;
  Reject opens reason textarea (min 3 chars required).
- ☐ Accept → ownership moves atomically; passport chain updates
  on `/verify/oeuvre/<passportId>`.
- ☐ Reject with reason → status flips to rejected; sender sees
  the reason.
- ☐ Decided transfer (accepted/rejected/cancelled/expired):
  read-only outcome, no action buttons.

### 9.13 Earnings (`app/oeuvre/earnings/page.tsx`)

- ☐ Balance = sum of `OeuvreSettlement.artistShare` where this
  user is the registered artist, minus completed/pending payouts.
- ☐ "Available to withdraw" matches `data.balancePaise`.
- ☐ Request-payout button disabled when `balance <
  minWithdrawalPaise` or `bankAccountOnFile === false`.
- ☐ Payout amount field validates min + max.
- ☐ Submit → `/v2/oeuvre/withdrawals` POST → history row appears
  with status "pending".
- ☐ Admin marks paid (in `.in` /admin/oeuvre/withdrawals) → status
  flips to "completed" on next refresh.
- ☐ Admin rejects with reason → status flips to "rejected", reason
  visible.
- ☐ History row colors match the design (gold=pending,
  success=completed, destructive=rejected/failed).

### 9.14 Profile (`app/profile/page.tsx`)

- ☐ Display name edit → updates everywhere the passport shows it
  (chain-of-ownership rows, "Current owner" badge).
- ☐ Location / Instagram / Website fields optional.
- ☐ Bank account holder, account number, IFSC — all required
  before a payout can be requested.
- ☐ IFSC auto-uppercases.
- ☐ Account number masks after save (shows last 4 only).
- ☐ Changing the bank number invalidates the stored RazorpayX
  fund account id (admin's next payout creates a fresh one).
- ☐ "Saved." confirmation appears; form doesn't lose unsaved
  values on error.

### 9.15 Public passport (`app/verify/oeuvre/[passportId]/page.tsx`)

**This is the one unauthenticated page.** A passerby scanning the
NFC tag or clicking a shared link lands here.

- ☐ **No auth required** — the page loads for signed-out users
  (open in an incognito window to verify).
- ☐ Passport ID in URL → `/v1/oeuvre/passports/<id>` GET returns 200.
- ☐ Unknown passport ID → "Passport not found" empty state, not a
  blank page or JSON error.
- ☐ Deleted / unlinked passport → same "not found" (don't leak that
  the id ever existed).
- ☐ Header renders:
  - Eyebrow "Oeuvre passport"
  - Artwork title in GZ Wordmark
  - "by {artistName}"
  - Current owner badge
  - "Commissioned work" badge if applicable
- ☐ Display card renders — the ceremonial snapshot with artwork
  image, QR code pointing back to this URL, GalleryZone branding.
- ☐ QR code points at the current page URL (open a QR reader on
  your phone to verify).
- ☐ Extra photos render in 2-col grid on wide, 1-col on mobile.
- ☐ Chain-of-ownership card:
  - Numbered newest-first (01 = current, 02 = previous, ...)
  - Current owner's row is gold-bordered (`--current` variant)
  - Dates render as "DD Mon YYYY → DD Mon YYYY" or
    "DD Mon YYYY → present" for the current row
- ☐ Verified-by card with passport ID in monospace code block.
- ☐ Footer: "Registered on Oeuvre, by galleryzone.in" with link
  opening in a new tab.

**Print test**: this is the "certificate" passerby will screenshot
or print. Cmd+P → the display card should render in color, no
crushed background, no cut-off text.

**Mobile view**: open on a real phone (not responsive mode) —
the display card must fit on a single viewport without horizontal
scroll.

### 9.16 Global / cross-cutting

- ☐ Site-wide header: wordmark links to `/oeuvre` for signed-in
  users, `/` for signed-out.
- ☐ Right-side menu: Collection / Profile / Sign out for signed-in;
  Sign in / Sign up for signed-out.
- ☐ Sign out works — clicking it → confirmation → redirect to `/`
  → next page load has no stale auth token.
- ☐ Back buttons use browser history; no dead-end navigation.
- ☐ Toast / inline errors never show raw Firebase or raw
  `ApiError.code` strings; always friendly copy.
- ☐ 404 → generic not-found page (Next default is OK; verify it
  doesn't leak the 404 route).
- ☐ No console `console.log` / `console.error` noise in production
  build (except intentional warnings).
- ☐ Lighthouse audit: Performance >= 85, Accessibility >= 90,
  Best Practices >= 90, SEO >= 90 on landing + passport pages.
- ☐ No inline `style={{...}}` attributes anywhere in `app/` — all
  visual tokens come from classes in `globals.css` (verify:
  `grep -rn "style={{" frontend-art/app --include="*.tsx"` → empty).

### 9.17 Payment race regressions (all of these must NOT reproduce)

The 22 Dec 2026 client incident "paid on Razorpay, thrown back to
checkout" had two root causes. These test both:

- ☐ **Race A — double-click `/fee/intent`**: open the pay-fee
  page, then rapid-double-click "Pay fee" in <100ms. Expected:
  exactly one Razorpay checkout opens; verify after payment
  returns `{paid: true}` not `{code: "bad_order"}`.
- ☐ **Race B — UPI pre-capture lag**: pay via PhonePe / GPay UPI.
  As soon as the payment success screen shows in the UPI app,
  switch back to Chrome. Expected: client shows "Verifying
  payment…" spinner for up to 20s, then success — not a bounce
  back with "Payment cancelled".

If either regresses, check:
1. backend commit `bc33baf` is deployed on Railway
2. frontend-web / frontend-art / mobile commits with the polling
   verify are deployed
3. Razorpay webhook endpoint is reachable from Razorpay's egress
   IPs (the webhook is the belt to the suspenders of the client
   verify poll — both must work).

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
