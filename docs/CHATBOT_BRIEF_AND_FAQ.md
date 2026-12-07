# GalleryZone Help Assistant — Build Brief + FAQ Gap List

**Purpose**: give every user (customer, artist, aggregator, admin) instant answers for navigation, money, NFC, delivery, taxes, legal questions — without routing to human support unless genuinely needed.

**Status today**: PR #44 shipped a frontend-only FAQ bot shell. This doc is what fills it.

---

## Part 1 — Architecture recommendation

### What we DON'T need

A full LLM. The questions are 95% factual ("where do I see my commission", "when does my payout land"). Hallucination here is dangerous (compliance, money, legal). Self-hosting an SLM (Llama 3.2, Phi-3, Gemma) is cost + maintenance that won't pay back at pre-launch volume.

### What we DO need — three-phase ladder

**Phase 1 — ship now (fuzzy keyword retrieval)**

- Already have `fuse.js@7.5.0` in `frontend-web/package.json`
- Index the curated FAQ list below (~150 Q+A pairs with tags + user-role scope)
- Weighted fuzzy search over `question + tags + answer_snippet`
- Threshold: confidence < 0.3 → "I couldn't find that — let me connect you with support"
- **100% deterministic, 0 infra cost, 0 hallucination risk, works offline**
- Covers ~60–70% of real queries if the FAQ is well-curated

**Phase 2 — after 2 weeks of chatbot logs (semantic retrieval)**

- Add vector embeddings using OpenAI `text-embedding-3-small` ($0.02 per 1M tokens — about $5/month at launch volume)
- Or free in-browser `@xenova/transformers` with `Xenova/all-MiniLM-L6-v2` (384-dim, 23 MB download per user, cached)
- Embed each FAQ at build time, store as JSON vector list
- Combine with Phase 1 fuzzy: fuse.js first, fall back to cosine similarity if no fuzzy match above threshold
- Covers ~80–85% of real queries

**Phase 3 — only if logs show >15% unanswered after Phase 2 (generative layer)**

- Add OpenAI `gpt-4o-mini` ($0.15 per 1M input tokens)
- STRICT system prompt: "Answer using ONLY the context FAQ passages below. If the user's question isn't covered, say 'I don't have that information — connecting you with support.' Never invent prices, timelines, or policies."
- Use top-3 FAQ hits as context → model rephrases for the user's exact question
- Add disclaimer in UI: *"AI-assisted answer — verify with support for financial/legal questions."*

### What to never use

- Self-hosted Llama/Phi/Gemma (operational overhead, cold start, fine-tune maintenance)
- Direct LLM Q&A without retrieval grounding (hallucinates money numbers)
- Closed-source chatbot SaaS (lock-in, data leakage risk, our data isn't theirs)

### Code shape

```
frontend-web/features/support/
├── faq-corpus.ts          — the big curated list from Part 2 below
├── faq-search.ts          — fuse.js wrapper, confidence scoring
├── chat-widget.tsx        — the existing PR#44 shell, extended
├── unanswered-log.ts      — fire-and-forget POST to backend when confidence < 0.3
└── (phase 2) faq-vectors.json — precomputed embeddings, generated at build
```

Backend: add `/v1/support/unanswered` endpoint that logs user query + role + timestamp to a `chatbotMisses` Firestore collection. Review weekly, add missing FAQs.

---

## Part 2 — FAQ corpus

Legend:
- ✅ = answer below is accurate, from the codebase
- ❓ = **client input needed** — see "Questions client must answer" at the bottom; I've written what I can but key numbers/policies are guesses

### Categories

1. [Account & Signup](#1-account--signup)
2. [Customer — Shopping & Checkout](#2-customer--shopping--checkout)
3. [Customer — Orders, Delivery, Returns](#3-customer--orders-delivery-returns)
4. [Customer — Ownership & COA](#4-customer--ownership--coa)
5. [Artist — Onboarding, KYC, Profile](#5-artist--onboarding-kyc-profile)
6. [Artist — Listing Artworks](#6-artist--listing-artworks)
7. [Artist — NFC & Certificate of Authenticity](#7-artist--nfc--certificate-of-authenticity)
8. [Artist — Sales, Payouts, Taxes](#8-artist--sales-payouts-taxes)
9. [Aggregator — Onboarding & MoU](#9-aggregator--onboarding--mou)
10. [Aggregator — Reservations & Display](#10-aggregator--reservations--display)
11. [Aggregator — Sales & Commissions](#11-aggregator--sales--commissions)
12. [Aggregator — Returns, Wallet, Remittance](#12-aggregator--returns-wallet-remittance)
13. [Payments & Refunds](#13-payments--refunds)
14. [Shipping & Logistics](#14-shipping--logistics)
15. [Taxes, Invoices, Legal](#15-taxes-invoices-legal)
16. [Navigation & UX](#16-navigation--ux)
17. [Technical Issues](#17-technical-issues)
18. [Support & Dispute](#18-support--dispute)

---

### 1. Account & Signup

**Q1.1 ✅ How do I sign up on GalleryZone?**
Go to `/register`. Pick your role: Customer (buy art), Artist (sell your art), or Aggregator (gallery owner). Enter email + password, confirm the 6-digit email OTP, then optionally add + verify your phone via WhatsApp OTP.

**Q1.2 ✅ Can I sign up with Google?**
Yes. Click "Continue with Google" on the login or register screen. On first Google sign-in you pick your role (Customer/Artist/Aggregator). Your email is auto-verified; you still need to add + verify your phone number from Profile → Phone.

**Q1.3 ✅ I didn't receive my email OTP.**
Check spam/junk folder. If still missing, click "Resend" on the verification screen. You can request a new code up to 5 times per hour. If still not arriving: your email provider is blocking us — try a different email, or contact support.

**Q1.4 ✅ I didn't receive my WhatsApp OTP.**
Phone verification uses WhatsApp (not SMS). Make sure WhatsApp is installed and your number is registered. If you still can't verify: you can skip this step and still use the site; the "Verify your phone" card on your Profile page lets you retry anytime.

**Q1.5 ✅ Can I change my role later?**
No. Your role (Customer/Artist/Aggregator) is set at signup and cannot be changed through the UI. If you need a different role, create a new account with a different email. Admin can grant role upgrades manually — contact support.

**Q1.6 ❓ Can one email be a customer + artist?**
No, one email = one role. ❓ Should we support linked accounts (one person, two roles)? No current plan.

**Q1.7 ✅ I forgot my password.**
On the login page click "Forgot password?" → enter your email → we'll email you a 6-digit code → enter it + your new password.

**Q1.8 ✅ How do I log out?**
Click your profile avatar (top-right) → "Sign out".

**Q1.9 ✅ How do I delete my account?**
Email support with your registered email. Account deletion is handled manually because of tax-record retention requirements (invoices and sales records must be preserved per Indian GST law).

**Q1.10 ❓ Can I update my email address?**
Currently no self-service UI to change the registered email. Contact support. (Phone and other profile details ARE editable from `/account/settings` or role-specific profile pages.)

**Q1.11 ✅ Is my data secure?**
Yes. Passwords never stored in plaintext (Firebase Auth). Bank account numbers are AES-256-GCM encrypted at rest. Tax details (PAN, GSTIN) are hashed. Firestore security rules deny all direct client reads of sensitive collections. All traffic is HTTPS.

**Q1.12 ❓ Do you share my data with third parties?**
Transactional only: Razorpay (payment processing), Shiprocket (shipping), Masters India (e-way bills ≥₹50k), Resend (emails), Meta (WhatsApp OTP). ❓ Client needs to confirm final privacy policy URL and content.

---

### 2. Customer — Shopping & Checkout

**Q2.1 ✅ How do I browse art?**
`/marketplace` shows every piece currently on sale. Filter by artist, category, size, or price. `/artists` lists every artist — tap one to see only their work.

**Q2.2 ✅ How do I favourite / wishlist a piece?**
Tap the heart icon on any artwork card or detail page. Signed-in users see all wishlisted pieces at `/wishlist`.

**Q2.3 ✅ How do I buy an artwork?**
Click "Add to cart" on the artwork detail page, then "Checkout". Add a delivery address, pick a shipping option, pay via Razorpay (card / UPI / net banking / wallet).

**Q2.4 ✅ Why is the delivery charge shown as "Shown at checkout" on the artwork page?**
Delivery depends on your pincode and the artist's pincode. We can't quote accurately until you add your address at checkout. The final delivery fee is displayed before payment.

**Q2.5 ❓ Is COD (cash on delivery) available?**
Not currently. All payments are prepaid online via Razorpay. ❓ Client to confirm long-term COD policy.

**Q2.6 ✅ Can I buy multiple pieces in one order?**
Each artwork is a separate order right now (one artwork per transaction). Cart can hold multiple pieces but checkout processes them individually. ❓ Multi-piece single checkout is a planned improvement.

**Q2.7 ❓ Do you ship outside India?**
No. All deliveries are within India only. ❓ International shipping — client to confirm timeline/policy.

**Q2.8 ❓ What if I want to see the artwork in person before buying?**
Some artworks are physically available at aggregator galleries. Look for the "At gallery" badge and tap for the gallery address + contact. ❓ We have no in-person showroom; client to confirm if that's correct for their model.

**Q2.9 ✅ How do I apply a coupon code?**
On the checkout page, under the price breakdown, there's a "Have a coupon?" field. Enter the code and tap Apply. Discounts come out of GalleryZone's margin, never off the artist or aggregator.

**Q2.10 ❓ Do you have a referral program?**
❓ No existing code. Client to specify if/when.

**Q2.11 ✅ Can I buy an artwork that's reserved by an aggregator?**
Yes — when you buy from an aggregator-held piece, you're buying FROM the gallery. The artwork detail page shows "At [Gallery Name]" and the price. The gallery handles packaging and the delivery.

**Q2.12 ❓ What's the minimum order value?**
No explicit minimum in code. ❓ Client to confirm if there's a soft minimum they want enforced.

**Q2.13 ✅ Are prices inclusive of GST?**
No. The displayed price is the artwork price. Final total = artwork price + 12% GST + delivery + small convenience fee. All shown in checkout breakdown before you pay.

**Q2.14 ✅ What's the convenience fee?**
A small platform fee (typically ~0.1% of pre-GST price, with 18% service GST on top). Covers gateway and processing costs. Shown separately in checkout.

**Q2.15 ❓ Can I gift an artwork to someone?**
❓ No gifting UI exists today — client to specify.

---

### 3. Customer — Orders, Delivery, Returns

**Q3.1 ✅ Where can I see my orders?**
`/account/orders`. Every order you've placed — paid, in transit, delivered, cancelled.

**Q3.2 ✅ How long does delivery take?**
Surface courier (Delhivery, Ekart, etc.) — typically 3–7 business days depending on distance. Shiprocket gives you an estimated delivery date at checkout. Track real-time from `/account/orders/<id>`.

**Q3.3 ✅ Where's my tax invoice?**
`/account/orders/<id>` → Download Invoice button. Available once the order status reaches "paid" or later.

**Q3.4 ❓ What's your return policy?**
❓ Not formally coded — client must specify the window (7 day / 14 day?), condition requirements, who pays return shipping, and refund timeline.

**Q3.5 ❓ How do I request a return?**
❓ No UI for customer-initiated returns today. Current flow: email support. Client should decide if this stays manual or needs a self-service button.

**Q3.6 ✅ My order got cancelled — why?**
Cancellations happen when: (a) you abandoned checkout and didn't complete payment, (b) the artist couldn't dispatch for a valid reason (damage during packing, NFC tag issue), (c) admin cancelled on compliance grounds. If the payment went through, you'll receive a full refund within 5-7 business days.

**Q3.7 ✅ When will I get my refund?**
Razorpay refunds take 5-7 business days to reflect on your card/account. Admin can see the refund status in our dashboard; we auto-retry failed refunds every 15 minutes for up to 24 hours before escalating.

**Q3.8 ❓ Can I change my delivery address after placing the order?**
Once the parcel is picked up by the courier, no. Before pickup (order status "paid" or "confirmed"), email support fast. ❓ Client to confirm policy.

**Q3.9 ✅ The courier marked my parcel delivered but I didn't receive it — what now?**
Contact support immediately with the AWB/tracking ID. We'll raise a shipping claim with Shiprocket. Don't close the Firestore order status discussion window.

**Q3.10 ✅ Can I track my shipment?**
Yes. `/account/orders/<id>` shows the current status (pickup → in_transit → out_for_delivery → delivered) in real time. Also shows carrier name, AWB number, and estimated delivery date.

**Q3.11 ❓ What if my artwork arrives damaged?**
Keep photos of the packaging + damage. Contact support within 48 hours of delivery. ❓ Client must define damage-claim process and insurance coverage.

**Q3.12 ✅ I have a question about my order — who do I contact?**
`/support` has a contact form. Admin sees all tickets. ❓ We don't currently display support phone/WhatsApp number — client to confirm.

**Q3.13 ❓ Is my purchase insured in transit?**
Shiprocket carries basic insurance on every booking (declared value = artwork price). ❓ Client to clarify what max amount is covered and the claim process.

---

### 4. Customer — Ownership & COA

**Q4.1 ✅ What is the NFC tag on my artwork?**
Every original artwork on GalleryZone has a tamper-evident NFC chip embedded in the back. Tap your phone (any NFC-enabled Android or iPhone) to the back of the piece to open its official provenance page showing the artist, the Certificate of Authenticity, and proof the piece came through GalleryZone.

**Q4.2 ✅ What if the NFC tag won't scan?**
Make sure NFC is enabled in your phone settings. Hold your phone's upper-back directly to the chip (usually near the artwork's back-centre or lower-right). If still no response, go to the artwork's `/artworks/<id>` page in the browser — you can view the COA there too.

**Q4.3 ✅ How do I transfer ownership if I resell the piece?**
From your `/account/collection` page, find the piece → Transfer. Enter the new owner's email. They'll receive a confirmation email. You pay a small transfer fee (❓ exact %) that goes to the original artist as a royalty.

**Q4.4 ❓ Can I resell my piece on GalleryZone?**
❓ Resale listings code exists (`resaleListings` collection) but the full secondary-market flow isn't launched. Client to confirm when it opens.

**Q4.5 ✅ Where's my Certificate of Authenticity?**
`/account/collection/<artworkId>` → the COA is displayed inline and downloadable as PDF. Same COA accessible by scanning the NFC tag.

**Q4.6 ❓ Can I get a physical certificate?**
We ship a printed COA with every original artwork at dispatch. If yours is missing or damaged, request a physical COA from `/account/collection/<artworkId>` → Request physical COA. ❓ Client to confirm whether a reissue fee applies and typical turnaround.

**Q4.7 ✅ What happens if I lose the NFC tag (chip damaged)?**
Contact support with photos. Admin can issue a replacement COA linking to the original artwork record. The chip itself can't be re-issued once destroyed, but your provenance stays intact in our database.

---

### 5. Artist — Onboarding, KYC, Profile

**Q5.1 ✅ How do I register as an artist?**
`/register` → select "Artist". Confirm email OTP, verify phone (recommended). Complete your profile at `/dashboard/profile`: bio, location, bank account, PAN, GSTIN (if registered), pickup address.

**Q5.2 ✅ What KYC documents do I need?**
Required: PAN (for tax deduction), bank account (for payouts), pickup address (for courier pickups), name + legal address. Optional but recommended: GSTIN (if you're GST-registered; without it we deduct TDS at a higher rate), Aadhaar (for identity verification via DigiLocker — faster KYC).

**Q5.3 ✅ How long does KYC verification take?**
Automated checks (PAN format, GSTIN lookup) are instant. Admin manual review for first-time artists typically within 24–48 business hours. You'll receive an email when approved.

**Q5.4 ❓ Do I need to be GST-registered to sell on GalleryZone?**
No. Unregistered artists can sell too — GalleryZone collects + remits GST on your behalf. But: without a GSTIN we deduct TDS at the higher rate (10% for ≥₹50k invoices under section 194-O, instead of the ~1% for GSTIN-holders). ❓ Client to confirm exact TDS percentages.

**Q5.5 ❓ Is there a joining fee?**
No signup fee today. ❓ Client to confirm any planned subscription or listing fee.

**Q5.6 ✅ How do I edit my artist bio?**
`/dashboard/profile` → Bio section. Also controls your public artist page (`/artists/<yourSlug>`): headline, social-proof video URL, Instagram link, website.

**Q5.7 ✅ Can I use a stage name / pseudonym?**
Yes. Your artist name (public) can differ from your legal name (for payouts and tax). Set stage name in Profile → Public Name; keep legal name in Profile → KYC.

**Q5.8 ❓ Can I have multiple artist accounts (for different art styles)?**
Not supported. One email = one artist account. ❓ Client to confirm if duo/collective accounts are planned.

**Q5.9 ✅ What's the MoU I see in my dashboard?**
A short agreement between you and GalleryZone covering commission, payout terms, dispute resolution, and tax handling. Signable in-app at `/dashboard/mou`. You must sign the MoU before your first artwork goes live.

**Q5.10 ❓ What's the commission rate?**
GalleryZone's platform markup (the margin between artist price and customer display price) is configured by rate-config version. ❓ Client must share the current public-facing number ("15% commission", "20%", etc.) and whether it's flat or tiered.

---

### 6. Artist — Listing Artworks

**Q6.1 ✅ How do I list an artwork?**
`/dashboard/artworks` → "New artwork". Fill title, description, dimensions, medium, year, category, artist type (regional classification). Upload at least 3 photos (strongly recommended — more = more conversion). Set your price. Submit for admin review.

**Q6.2 ✅ How long does admin review take?**
Typically 24–48 business hours. You'll get an email when approved + the piece appears on `/marketplace`. If rejected you'll see the reason and can resubmit after fixes.

**Q6.3 ❓ What photo quality / size do you require?**
Recommended: minimum 1920×1920 px, JPEG or PNG, well-lit, true-to-colour, uncluttered background. ❓ Client to confirm official minimum resolution, file size cap, and whether colour-profile matters.

**Q6.4 ✅ How many photos per artwork?**
Minimum 3 strongly encouraged (front + detail + back/signature). Maximum 8. The first photo is the cover image shown on marketplace cards.

**Q6.5 ✅ Can I edit a listed artwork?**
Yes, within 7 days of first listing OR until first purchase/reservation (whichever is earlier). After that, major fields (price, dimensions, medium) are frozen for buyer-protection reasons. Title and description can still be edited.

**Q6.6 ✅ How do I withdraw/unlist an artwork?**
`/dashboard/artworks/<id>` → "Delist". Admin review for delisting: same-day usually.

**Q6.7 ✅ Can I set my own price?**
Yes. Enter the "artist price" (what you want in your pocket before tax). GalleryZone adds the platform markup to show the final "display price" to buyers. Both are visible on your artwork card.

**Q6.8 ❓ Is there a minimum / maximum price?**
❓ No enforced bounds. Client to confirm if they want a floor (e.g. ₹500 minimum) and/or ceiling (e.g. ₹5,00,000 before special review).

**Q6.9 ❓ Can I offer a discount on my own work?**
Not through the UI currently. Lower the artist price directly if you want to reduce the listing. ❓ Client to confirm planned discount/sale feature.

**Q6.10 ✅ What are the categories I can list in?**
126 art types organised regionally (e.g. "Bihar: Madhubani (Mithila) Painting", "Rajasthan: Phad Painting"). Also broad categories: Painting, Sculpture, Print, Mixed Media, Digital. Full list visible when you start a new artwork.

**Q6.11 ❓ Can I list limited-edition prints?**
❓ Every NFC-tagged artwork is treated as unique. Multi-edition prints need discussion — client to confirm policy.

**Q6.12 ✅ How do I know if my piece sold?**
Email + in-app notification + `/dashboard/sales` shows status "sold" and settlement timeline. The artwork's status automatically updates.

**Q6.13 ❓ What packaging guidelines should I follow?**
❓ Formal packaging guide needed from client. Key must-haves: waterproof wrap, rigid corner protection, "fragile" markings, flat shipping only (no roll for canvases), include the printed COA inside, don't ship without locking the NFC tag.

**Q6.14 ❓ Do you provide packaging materials?**
❓ Client to confirm whether artists source their own materials or whether a packaging kit is sent.

**Q6.15 ❓ Can I sell the same piece elsewhere (Instagram, my own site)?**
❓ Needs client input. Standard marketplace rule: when listed on GalleryZone, exclusivity until sold OR delisted. If sold outside, you must delist immediately — unreported outside sales may incur a penalty per the MoU.

---

### 7. Artist — NFC & Certificate of Authenticity

**Q7.1 ✅ What's the NFC tag used for?**
Every original artwork gets an NFC chip embedded on the back. When a buyer taps their phone to it, they land on the artwork's verified page showing you as the artist + a Certificate of Authenticity. Protects buyers from fakes and protects your work's provenance across future resales.

**Q7.2 ❓ Where do I get NFC tags?**
❓ Client to confirm: are tags shipped to artists? Available at warehouses? Purchased from a specific supplier? How many per packet? Cost?

**Q7.3 ✅ How do I link an NFC tag to an artwork?**
`/dashboard/artworks/<id>` → NFC & COA tab. Tap "Link tag" on your phone (Android or iPhone with NFC). Hold phone to the chip for 2–3 seconds. The chip's UID is bound to this artwork server-side.

**Q7.4 ✅ How do I lock an NFC tag?**
Same NFC tab → "Lock tag". The lock is **irreversible** — once locked, the chip's URL cannot be changed. Must be done AFTER final link but BEFORE dispatch. The piece cannot be shipped if the tag is unlocked.

**Q7.5 ✅ I locked the wrong tag by mistake — what now?**
Request a new tag + re-link (contact support). The old chip is dead (locked to the wrong artwork) and cannot be re-used. Admin can issue an override to use a replacement tag.

**Q7.6 ✅ What if I don't have an NFC-capable phone?**
Any Android from 2016 onwards supports NFC. iPhones (7 and newer) support reading NFC. Without an NFC phone you cannot link/lock tags — you can hand the physical art + unlinked tags to an admin for manual provisioning.

**Q7.7 ❓ Can I link a tag while offline?**
Partially yes — the mobile app has an offline queue (audit 10.1): if you lock a tag without network, it syncs when connectivity returns. The server treats repeat locks as idempotent so it's safe.

**Q7.8 ❓ How much does an NFC tag cost per piece?**
❓ Client to confirm — is it bundled in platform fee, or billed separately per tag?

**Q7.9 ✅ Where does the COA (Certificate of Authenticity) come from?**
Auto-generated by GalleryZone when the admin approves your artwork. You see a draft in `/dashboard/artworks/<id>` → COA tab. The final version includes artist name, title, dimensions, medium, year, GalleryZone platform seal, NFC UID, and issue date.

**Q7.10 ❓ Can I design a custom COA?**
No. Uniform COA format for brand consistency and legal defensibility. ❓ Client to confirm if premium artists can request a custom template.

---

### 8. Artist — Sales, Payouts, Taxes

**Q8.1 ✅ When do I get paid after a sale?**
Settlement is released 7 days after the buyer confirms delivery (the settlement "release-after" window). Admin then triggers the payout, which lands in your bank account within 2-3 business days via NEFT/RTGS/RazorpayX. End-to-end: ~10 business days from delivery to money-in-bank.

**Q8.2 ✅ How is my payout calculated?**
Your artist price minus deductions: TDS (as per your KYC status), platform commission (❓ client to share rate), any outstanding penalty balance. Full breakdown visible on your purchase-cum-payment bill (Rule 52 compliant).

**Q8.3 ❓ What's the TDS rate on my payout?**
❓ Client to confirm. Standard section 194-O TDS: 1% for GSTIN-holders with PAN, up to 10% for unregistered sellers. Varies by annual turnover threshold.

**Q8.4 ✅ Where do I see my sales history?**
`/dashboard/sales`. Lists every order of your work with status, amount, settlement status, and payout date.

**Q8.5 ✅ How do I download my payout voucher?**
`/dashboard/payouts/<settlementId>` → Download purchase-cum-payment bill. Rule 52 compliant, suitable for your accountant.

**Q8.6 ✅ Can I withdraw money anytime?**
No — payouts are tied to specific settled sales, released on the schedule above. You don't have a "withdrawable wallet balance"; each sale settles independently.

**Q8.7 ❓ What if a payout is delayed?**
Delays beyond 3 business days post-settlement → contact support. Possible causes: bank account mismatch, KYC incomplete, TDS calculation review. ❓ Client to confirm escalation SLA.

**Q8.8 ❓ Can I get a sales report for my accountant?**
`/dashboard/sales` → Download CSV (planned). ❓ Confirm whether this export exists today.

**Q8.9 ✅ Do I get a resale royalty if a buyer re-sells my piece?**
Yes. If the piece is transferred to a new owner via GalleryZone's transfer flow, a royalty (❓ exact %) is auto-paid to you. Shows in your Sales history as "artist_royalty" settlement.

**Q8.10 ❓ What's the resale royalty %?**
❓ Client to confirm — was mentioned as 2% in code comments but client should ratify.

**Q8.11 ✅ How do I change my bank account?**
`/dashboard/profile` → Bank account section. Enter new account number + IFSC. Payouts are paused until admin re-verifies (1 business day typical). Previous payouts are unaffected; only future ones go to the new account.

**Q8.12 ❓ Do you deduct any charges from my payout?**
Platform commission is baked into the markup — you entered your price, buyer pays markup, you get your price minus TDS. No hidden processing fees. ❓ Client to confirm any specific scenario-based charges.

**Q8.13 ✅ Is my sale legally invoiced?**
Yes. Buyer gets a tax invoice (GalleryZone issues it); you get a purchase-cum-payment bill (Rule 52 compliant). Both are legally valid for GST and income-tax filings.

**Q8.14 ❓ What if a buyer requests a refund after I've already been paid out?**
If before payout release: refund deducts from the settlement. If after payout release: GalleryZone absorbs the refund; your payout stays yours. ❓ Client to confirm, especially the "artist retains payout" claim.

---

### 9. Aggregator — Onboarding & MoU

**Q9.1 ✅ What's an aggregator on GalleryZone?**
A physical gallery / curator / art-space that reserves original artworks for in-person display, then sells to walk-in buyers OR returns unsold pieces after the display window. Think consignment model — you take temporary custody; title stays with the artist until a sale.

**Q9.2 ✅ How do I register as an aggregator?**
`/register` → select "Aggregator". Confirm email OTP. Complete Business profile at `/aggregator/profile`: gallery name, address, GSTIN, bank account, pickup address, CIN if registered company. Sign the MoU.

**Q9.3 ✅ Is GST registration required for aggregators?**
Yes — commissions trigger GST. You must provide a valid GSTIN before you can reserve your first piece.

**Q9.4 ✅ What's in the MoU?**
Commission structure, payment terms, dispute resolution, aggregator obligations (safe-keeping of consigned art, timely payment of commission, honest sales reporting), and termination clauses. Signable at `/aggregator/mou`. Mandatory before your first reservation.

**Q9.5 ❓ Can I use my existing gallery's GSTIN?**
Yes. GSTIN is per legal entity — if your gallery is a registered firm/LLP/company, use that GSTIN.

**Q9.6 ❓ What's the aggregator commission structure?**
Progressive — commission % increases monthly over the display window. Also tiered by your lifetime pre-GST turnover with GalleryZone (higher tier = higher rate). ❓ Client to confirm exact month-by-month and tier-by-tier percentages. (Memory: "aggregator slabs measure lifetime pre-GST total; higher rate applies next month after crossing" — needs the actual numbers.)

---

### 10. Aggregator — Reservations & Display

**Q10.1 ✅ How do I reserve an artwork?**
`/aggregator/inventory` shows every piece available to reserve. Tap one → Reserve. Confirm your offer price (you can price it higher than GalleryZone's suggested selling price if your gallery justifies a premium). Pay the advance + delivery deposit via Razorpay. The piece ships to you via Shiprocket.

**Q10.2 ✅ How much is the advance?**
5% of your selling price for Month 1. The advance protects the artist against no-sale. If you sell within the window, the advance is applied towards the final settlement. If you return unsold, the advance is refunded (minus the delivery deposit which stays with the platform).

**Q10.3 ✅ How much is the delivery deposit?**
Covers the inbound courier cost (artist → your gallery). Varies by distance, weight, and declared value. Shown at reservation checkout, typically ₹100–₹500 per piece.

**Q10.4 ✅ How long can I keep a reserved piece?**
30 days of display, counted from the day Shiprocket marks the piece delivered to your gallery (not from reservation). If you need longer, request an extension from `/aggregator/collection/<holdingId>` — admin can approve one extension per piece.

**Q10.5 ✅ Where do I see my current reservations?**
`/aggregator/collection`. Shows every piece currently in your custody with expiry countdown, sale status, and shipping status.

**Q10.6 ✅ Can I reserve multiple pieces at once?**
Yes. Reserve as many as you want — each is a separate reservation with its own advance and 30-day window. No bulk limit today.

**Q10.7 ❓ What if I run out of advance money?**
Each reservation is paid at the time of reservation. There's no "aggregator wallet" you pre-fund. ❓ Client to confirm long-term model — some aggregators have asked for pre-funded wallets.

**Q10.8 ✅ Can I extend the display window?**
Once per piece, up to a maximum of one month beyond the original 30 days. Request from the holding detail page. Admin decides (usually approved).

**Q10.9 ✅ What if a reserved piece arrives damaged?**
Photograph everything (outer packaging, inner wrapping, the damage) and contact support within 24 hours of delivery. We'll file a Shiprocket claim and either replace the piece (if available) or refund your advance + deposit.

**Q10.10 ❓ Do I need insurance on consigned pieces?**
Shiprocket's inbound booking carries basic transit insurance. Once at your gallery, pieces are in YOUR custody — insurance is your responsibility. ❓ Client to confirm official position on venue insurance.

---

### 11. Aggregator — Sales & Commissions

**Q11.1 ✅ How do I record a sale?**
`/aggregator/sales` → "Record new sale". Pick the holding, enter buyer details (name, phone, delivery address), enter sale price, choose courier or self-pickup. Confirm. Buyer receives a tax invoice; artist is notified.

**Q11.2 ✅ What's my commission on a sale?**
Commission depends on which month of the display window the sale happens in, and your lifetime turnover tier. Full breakdown visible on your aggregator commission invoice at `/aggregator/sales/<saleId>`. ❓ Client to publish the exact monthly rates.

**Q11.3 ✅ Where does the money go when I sell?**
Buyer pays the sale price to you (if you collect cash/UPI at the gallery) OR to GalleryZone (if you booked them through our Razorpay flow). Settlement: artist gets their contracted share, you keep commission, GalleryZone takes the platform cut. Money flow is tracked in `/aggregator/wallet` and on each sale's detail page.

**Q11.4 ✅ Can I set my own sale price at the gallery?**
Yes. You can price the piece higher than GalleryZone's recommended display price — the uplift is additional margin for you (split per the MoU).

**Q11.5 ❓ What if a buyer at my gallery wants to pay by UPI direct to me?**
Allowed — but you must report the sale on the platform within 24 hours and remit GalleryZone's platform cut + GST. Unreported in-person sales violate the MoU. ❓ Client to confirm official policy.

**Q11.6 ✅ How does the aggregator commission invoice work?**
GalleryZone issues you a commission invoice for each sale (shows the commission split, your share, the GST breakdown). Download from `/aggregator/sales/<saleId>` → Commission invoice PDF. Legally valid for your GST filings.

**Q11.7 ❓ Can I pay GalleryZone's share in a batch at month-end?**
Current flow: commission is settled per sale. Batched remittance is possible via `/aggregator/wallet` → Remittance. ❓ Client to confirm if this is encouraged or discouraged.

**Q11.8 ❓ What if I underprice a piece (sell for less than artist's contracted price)?**
The artist always receives their contracted artist-price; your margin absorbs the shortfall. You cannot sell below the artist price without admin override. ❓ Client to confirm.

**Q11.9 ✅ What's the "wallet" I see in my dashboard?**
Shows your current commission balance (money from completed sales awaiting remittance to GalleryZone, OR delivered-sales advance returns owed back to you). Not a top-up wallet — it's a running balance view.

**Q11.10 ❓ When do I get my money?**
Commission earned on in-person sales: you keep immediately (you collected it). GalleryZone invoices you for the platform cut; you remit. Online-paid-through-platform sales: commission credited to your aggregator_payable account, released after buyer-confirmed delivery + 7 days. ❓ Client to publish the SLA.

---

### 12. Aggregator — Returns, Wallet, Remittance

**Q12.1 ✅ How do I return an unsold piece?**
`/aggregator/collection/<holdingId>` → "Return". Shiprocket books the return leg (artist's pickup to your drop). Delivery challan is auto-generated. Your advance is refunded minus the forfeited delivery deposit.

**Q12.2 ✅ When should I return a piece?**
Before the 30-day display window expires. If you let the window expire without returning, the system auto-flags it and support may enforce return + charge for extended-custody.

**Q12.3 ❓ Can I buy the piece myself after displaying it?**
Yes — a sale is a sale, record it as any other sale through `/aggregator/sales`. ❓ Client to confirm whether self-purchase changes commission.

**Q12.4 ✅ What happens if I don't return before expiry?**
Auto-sweep: on day 31 the system marks the holding "returned", refunds your advance, and forfeits the delivery deposit. You'll receive an email reminder on day 20, another on day 28, and a final notice on day 31.

**Q12.5 ❓ What if the piece was damaged while at my gallery?**
❓ Client to specify insurance/damage policy. Current approach: file a dispute, admin reviews, deduction from your next remittance may apply.

**Q12.6 ✅ Where's my delivery challan (consignment document)?**
Each reservation has two challans:
- Inbound (artist → your gallery): `/aggregator/collection/<holdingId>` → Download inbound challan
- Return or outbound sale (your gallery → next destination): same page → Download return/outbound challan

Legally required document for courier movement.

**Q12.7 ✅ Is the e-way bill included?**
If the piece value is ≥₹50,000, yes — GalleryZone auto-generates and stamps the e-way bill number onto the challan. You'll see it top-right of the PDF.

**Q12.8 ❓ What if I move a piece from my main gallery to a satellite location?**
Not currently supported. The piece's "custody" is tied to your aggregator account, not specific locations. ❓ Client to confirm multi-location model.

---

### 13. Payments & Refunds

**Q13.1 ✅ What payment methods do you accept?**
Razorpay handles: credit/debit cards (Visa, Mastercard, RuPay, Amex), UPI (all apps), net banking (all major Indian banks), wallets (Paytm, PhonePe, MobiKwik, etc.), EMI (for amounts >₹3,000 on supported cards).

**Q13.2 ❓ Is EMI available on all artworks?**
EMI is a Razorpay capability — availability depends on your card issuer and the amount. ❓ Client to confirm if we explicitly enable it for all orders.

**Q13.3 ✅ Is my payment information secure?**
Razorpay is PCI DSS Level 1 certified. Card details never touch GalleryZone's servers — all card entry happens in Razorpay's hosted checkout. We only store the payment reference ID.

**Q13.4 ✅ How do refunds work?**
Admin issues the refund from `/admin/orders/<id>` → Refund. Razorpay credits your original payment method within 5-7 business days. If the refund fails, our system auto-retries every 15 minutes for up to 24 hours before escalating.

**Q13.5 ❓ Will I receive a credit note for a refund?**
❓ Refunds against paid orders should trigger a credit note per GST rules. Client to confirm the credit-note generation UX is live.

**Q13.6 ✅ Can I pay partially (part now, part later)?**
Only for aggregator reservations (advance now, settlement later). Marketplace purchases are full-payment-upfront.

---

### 14. Shipping & Logistics

**Q14.1 ✅ Who ships GalleryZone orders?**
Shiprocket is our logistics aggregator. We pick from a curated list of surface couriers (Delhivery Surface, Ekart, Xpressbees, etc.) for every booking. Air couriers are vetoed for art pieces because of handling and cost reasons.

**Q14.2 ✅ How is the shipping rate calculated?**
Shiprocket quotes based on pickup pincode, drop pincode, parcel weight (artist enters at list time), and declared value (= sale price). We show you the quote at checkout before you pay. Within ±₹30 of what Shiprocket actually charges.

**Q14.3 ❓ Can I choose my own courier?**
Not from the UI — Shiprocket picks the cheapest surface courier serving your pincode. ❓ Client to confirm if premium courier selection is planned.

**Q14.4 ❓ What if my pincode isn't serviceable?**
Shiprocket covers 24,000+ pincodes in India. If yours isn't covered, the quote fails and you can't checkout. Contact support. ❓ Client to confirm fallback.

**Q14.5 ✅ What's an e-way bill?**
A mandatory tax document for interstate/intrastate movement of goods worth ≥₹50,000 in India. GalleryZone auto-generates it via Masters India's NIC integration for any shipment above the threshold, and it's printed on the delivery challan automatically.

**Q14.6 ✅ What if the e-way bill fails to generate?**
The shipment still ships (we don't block dispatch). Admin sees the failure in `/admin/eway-bills` with the exact NIC error code, and retries from there once the underlying issue (invalid GSTIN, missing state code, etc.) is fixed.

**Q14.7 ❓ Do you ship fragile items differently?**
Artist is responsible for packaging; Shiprocket's generic surface courier handles the parcel. We don't currently have a "fragile" service tier. ❓ Client to confirm packaging expectations.

---

### 15. Taxes, Invoices, Legal

**Q15.1 ✅ What GST rate applies to art?**
12% for original paintings and drawings (HSN 9701), 12% for sculpture (HSN 9703). Handicrafts may have different rates — check with admin for your specific category.

**Q15.2 ✅ Is the price I see inclusive of GST?**
No. Displayed price is pre-GST. Final checkout breakdown shows: artwork + GST + delivery + convenience fee + convenience GST = total.

**Q15.3 ✅ Who issues the tax invoice?**
GalleryZone (as the marketplace / GST-registered seller). The artist appears on the invoice as "Sold By" with their own PAN/GSTIN. For aggregator sales, invoice shape is similar — GalleryZone is the invoicing entity.

**Q15.4 ✅ Where do I download my tax invoice?**
- Customer: `/account/orders/<id>` → Download invoice
- Admin: `/admin/orders/<id>` → Download tax invoice (PDF) button
- Direct URL: `/v1/orders/<orderId>/invoice.pdf`

**Q15.5 ✅ Invoice format compliance?**
Rule 46 compliant: invoice number, GSTIN, HSN, line-by-line GST breakdown, IGST/CGST+SGST/UTGST applied per state pairing, buyer + seller addresses, place of supply.

**Q15.6 ❓ What if I need a GSTIN on my invoice as a buyer?**
Add GSTIN to your account via `/account/settings` BEFORE placing the order. We can't amend invoices after issuance. ❓ Client to confirm if B2B invoice flow exists today.

**Q15.7 ✅ What's a delivery challan?**
Used for goods movement without an immediate sale (artist → aggregator consignment, returns). Rule 55 compliant. Includes consignor, consignee, HSN, quantity, value, and reason for movement. Auto-generated at reservation + return time.

**Q15.8 ✅ What's a purchase-cum-payment bill?**
Rule 52 compliant document for artist payouts. Shows the artist's share, TDS deducted, deductions (convenience, technology, service GST), and net amount paid. Legally valid for artist's GST + income-tax filings.

**Q15.9 ❓ Where's your privacy policy?**
`/privacy` ❓ Client to confirm URL and ratify content.

**Q15.10 ❓ Where's your terms of service?**
`/terms` ❓ Same.

**Q15.11 ❓ What's your refund policy formal document?**
❓ Needs client input. Probably at `/refunds` or embedded in ToS.

---

### 16. Navigation & UX

**Q16.1 ✅ How do I find a specific artist?**
`/artists` → scroll or search. Each artist has their own page (`/artists/<slug>`) with bio, every piece they've listed, and their social links.

**Q16.2 ✅ How do I filter by category?**
On `/marketplace`, use the filter sidebar (left on desktop, top on mobile). Filter by: art type (126 options), size (small/medium/large), price range, availability (on marketplace or at a gallery).

**Q16.3 ✅ How do I search?**
Top-right of marketplace, search bar. Searches across artwork title, description, artist name, and tags.

**Q16.4 ✅ How do I switch between light/dark mode?**
Top-right, click the sun/moon icon. Preference is saved to your device.

**Q16.5 ✅ How do I switch roles if I have access to multiple portals (artist + aggregator)?**
One role per account, so not applicable today. If admin has granted you additional privileges, the extra menus appear in your sidebar automatically.

**Q16.6 ✅ Where's the admin console?**
`/admin` — admin-only. Non-admins hitting this URL get a 404 (we don't confirm it exists).

**Q16.7 ✅ Where do I see my notifications?**
Bell icon top-right. Lists recent events relevant to you (order status changes, sales, messages). Cleared automatically after 30 days.

**Q16.8 ❓ Is there a mobile app?**
Yes — Flutter app on Android (Play Store) and iOS (App Store). ❓ Client to publish the exact store URLs once Play Store review completes.

**Q16.9 ✅ Does the website work on mobile browsers?**
Yes, fully responsive. Every feature on desktop works on mobile. Progressive enhancement — NFC scanning on mobile browsers (Android) will open artwork pages directly.

**Q16.10 ❓ Is the site available in regional languages?**
English only today. ❓ Client to confirm Hindi / regional language plans.

---

### 17. Technical Issues

**Q17.1 ✅ The site is slow — what should I do?**
Hard-refresh the page (Ctrl+Shift+R on Windows, Cmd+Shift+R on Mac). If still slow: try a different browser, check your internet connection, and report via `/support` with a screenshot.

**Q17.2 ✅ I'm getting an error when paying.**
Common causes: card expired, insufficient funds, 3-D Secure OTP timeout, bank gateway issue. Try a different payment method. If the error persists on multiple methods, it's likely a Razorpay-side issue — wait 5 minutes and retry.

**Q17.3 ❓ The site shows the wrong currency.**
We're INR-only; the site should always show ₹. If you see another currency, report via `/support`. ❓ No multi-currency support planned.

**Q17.4 ✅ The NFC tag won't scan from my phone.**
(1) Ensure NFC is turned on in phone settings. (2) Hold phone upper-back to the chip firmly. (3) Try a different angle or position. (4) If the chip is damaged, visit the artwork page in your browser.

**Q17.5 ❓ I got a "Shiprocket not configured" error at checkout.**
This is a server-side configuration issue. Contact support — do not retry with another card, the error isn't about your payment.

**Q17.6 ❓ I can't upload a photo (artist listing).**
Max file size: ❓ (10 MB typical). Allowed formats: JPEG, PNG. If upload fails: try a smaller file, use JPEG instead of PNG, check internet connection.

**Q17.7 ✅ My session keeps expiring.**
Firebase tokens last 1 hour and auto-refresh in the background. If you're being kicked out, your refresh-token is being rejected — most likely cause: admin revoked all sessions (for a security event). Just sign back in.

**Q17.8 ❓ Push notifications aren't working.**
Mobile app — enable notifications in your phone's app settings. Web — browser notifications must be granted via the prompt that appears once. ❓ Client to confirm web-push support status.

---

### 18. Support & Dispute

**Q18.1 ✅ How do I contact support?**
`/support` → contact form. Ticket goes to admin inbox; response typically within 24 business hours. ❓ Client to confirm official email + WhatsApp support contact.

**Q18.2 ❓ Do you have a support phone number?**
❓ Client to confirm — if yes, publish; if no (email-only), make that clear.

**Q18.3 ❓ What hours is support available?**
❓ Client to confirm. Suggest: Mon-Fri 10am-7pm IST.

**Q18.4 ❓ How do I dispute a transaction?**
Via `/support`, select "Payment / Refund Dispute". Attach: screenshot of Razorpay transaction, order ID, description of the issue. We respond within 2 business days. ❓ Client to confirm specific SLA and escalation path.

**Q18.5 ❓ My question isn't answered here.**
Email ❓ (official support email) or use `/support` → General Enquiry.

---

## Part 3 — Questions client MUST answer

The chatbot cannot ship without these. Consolidated list:

### Money & commission (CRITICAL)
1. Exact platform markup %
2. Aggregator commission: month-by-month % within display window
3. Aggregator commission: lifetime-turnover tier thresholds + bonus
4. Aggregator Month 1 advance %: is 5% confirmed?
5. Delivery deposit calculation formula (currently somewhere between ₹25 and ₹2500 in code)
6. Resale royalty % to original artist
7. Transfer fee % for ownership transfer
8. TDS rate for artist payouts (GSTIN vs non-GSTIN)
9. Convenience fee %
10. Minimum / maximum artwork price allowed on platform

### Timelines & SLAs
11. KYC turnaround time (artists + aggregators)
12. Artwork review turnaround
13. Artist payout SLA post-delivery
14. Aggregator remittance deadline
15. Return window for marketplace buyers
16. Damage claim window after delivery
17. Support response SLA

### Policies
18. Return policy: who pays return shipping, condition requirements
19. Cancellation policy (buyer-initiated after payment)
20. Damaged-in-transit claim process (who files, who receives)
21. Lost-in-transit resolution
22. Artist exclusivity: can they sell the same piece elsewhere?
23. Off-platform sale penalty % (artist sells outside after listing)
24. GST mandatory for artists above ₹X turnover threshold
25. Aggregator damage to consigned art — liability
26. Insurance coverage on consigned pieces at aggregator galleries
27. Multiple aggregator reservations of same piece — queueing rules

### Materials & operations
28. NFC tag procurement: who supplies, cost per tag, how artists get more
29. Packaging guidelines + whether packaging kit is provided
30. Physical pickup addresses for admin/warehouse
31. In-person showroom policy
32. Multi-location aggregator (gallery chains)

### Contact & support
33. Official support email
34. Official support phone / WhatsApp
35. Support hours
36. Office address (for legal correspondence)
37. Grievance officer details (mandated by Indian e-commerce rules)

### Legal docs
38. Privacy policy content + URL
39. Terms of service content + URL
40. Refund policy formal document
41. MoU current version — share text so chatbot can answer specific clauses
42. Grievance redressal mechanism

### Feature decisions (shape the answers)
43. COD — Y/N permanent or planned?
44. International shipping plan?
45. Multi-piece single checkout — is it coming?
46. Gifting feature — Y/N?
47. Referral program — Y/N, mechanics?
48. B2B / bulk order flow — Y/N?
49. Resale listings secondary market — launch date?
50. Hindi / regional language — planned?

### Strategic / commercial
51. Does GalleryZone take any fee on failed/abandoned checkouts? (No in current code.)
52. Is there a joining fee for artists or aggregators?
53. Is there a subscription tier for premium artists?
54. Promoted / featured artwork — mechanics + cost
55. Press, media kit, investor relations contact

---

## Part 4 — How to wire this into the chatbot (implementation checklist)

1. **Convert Part 2 into a structured data file** at `frontend-web/features/support/faq-corpus.ts`:
```ts
export type FAQ = {
  id: string;
  question: string;
  answer: string;
  roles: readonly ("customer" | "artist" | "aggregator" | "admin" | "anyone")[];
  category: string;
  tags: string[];
};
```

2. **Index with fuse.js** on first widget open (lazy — the corpus is ~200 KB):
```ts
const fuse = new Fuse(corpus, {
  keys: [
    { name: 'question', weight: 0.6 },
    { name: 'tags', weight: 0.25 },
    { name: 'answer', weight: 0.15 },
  ],
  threshold: 0.4,
  includeScore: true,
});
```

3. **Role-scope the search** — if user is signed in, bias to their role's FAQs first.

4. **Log unanswered queries** — fire-and-forget POST to `/v1/support/unanswered` with `{query, role, confidence}`. Admin reviews weekly and client adds answers to the corpus.

5. **Fill in all ❓ items** from Part 3 before the chatbot goes to real customers.

6. **Build test**: run the chatbot on 30 real pre-launch questions from the client/team. Measure: % answered by Phase 1 fuzzy. If ≥60%, ship. If lower, either add more FAQs or move to Phase 2 (semantic).

---

## Part 5 — What to send client to get answers

Suggested email to the client:

> Hi [Client],
>
> To ship the help chatbot we need your answers on 55 open items — numbers, policies, legal docs. I've grouped them by topic in the attached doc (Part 3).
>
> The ones marked CRITICAL are blocking — without them the chatbot will give wrong answers on money and compliance questions.
>
> Could you give me a Google doc / spreadsheet with your answers? Even partial (e.g. "finalising the TDS rate — will share Tuesday") helps us ship the chatbot in the meantime.
>
> Thanks!

Attach this document.
