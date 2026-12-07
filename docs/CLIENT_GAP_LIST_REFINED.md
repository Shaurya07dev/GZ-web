# Client gap list — refined after reading MOUs v2026.4

**Context**: the earlier CHATBOT_BRIEF had 55 open items. After reading the artist MOU and the aggregator MOU in full (plus the plan doc), most of the "money & commission" questions are already answered — but there are new gaps too (things the MOU references but doesn't fix a number for).

This doc has TWO sections:

- **Part A** — what the MOUs answer definitively (I was asking unnecessarily)
- **Part B** — what's still genuinely unknown and needs client input

---

## Part A — Already answered by MOUs (removed from the client ask)

### Money & commission

| Question | Answer (MOU clause) |
|---|---|
| Aggregator commission % | Tier 1 Base 20%, Tier 2 Growth 35%, Tier 3 Elite 50% of the Markup Pool (= Listed Selling Price − Artist Price, pre-tax). Tier determined by previous month's eligible sales: ≤₹10L = T1, >₹10L to ₹50L = T2, >₹50L = T3. Current month applies new tier prospectively. (Aggregator MOU §9) |
| Aggregator advance % | 5% of artwork value, plus applicable delivery/logistics charges. (Aggregator MOU §7.1) |
| Aggregator advance refundable? | Yes — refunded on sale OR on clean return after 30-day display. Early Galleryzone recall → pro-rata adjustment + Galleryzone pays return logistics. (Aggregator MOU §7.3, §4.1) |
| Platform markup minimum % | Minimum 30% appreciation component — Listed Selling Price ≥ 130% of Artist Price (Artist MOU §23.7). Not a guarantee of market appreciation. |
| Marketplace commission on artist | **Zero** — Galleryzone does NOT take a cut from marketplace sales beyond the markup it already applies on listing. Only statutory taxes, shipping, payment gateway charges are deducted. (Artist MOU §23.2, §23.6) |
| Aggregator-sale deduction on artist | ≤10% of Artist Price for Galleryzone's internal commercial deduction (does NOT include statutory taxes, shipping, aggregator share, pass-through). (Artist MOU §23.3, §23.4) |
| Resale royalty % to original artist | 2% × (Resale Price − Original Purchase Price), where positive. Excludes taxes, delivery, platform charges from both sides of the subtraction. Zero/negative difference = no royalty. (Artist MOU §25, aligns with memory `project_commission_slabs_pre_gst.md`) |
| Settlement timing (artist) | Ordinarily within **7 business days** after successful delivery + buyer payment receipt, subject to verification/reconciliation. (Artist MOU §23.8) |
| Settlement timing (aggregator) | Within **15 business days** of payment receipt + delivery confirmation + return/cooling-off expiry. (Aggregator MOU §9.7) |
| Payment gateway charges | Borne by aggregator for aggregator sales (deducted from incentive). Artist marketplace sales: customer pays, Galleryzone absorbs. (Aggregator MOU §9.10; Artist MOU §11.6) |

### Timelines

| Question | Answer |
|---|---|
| Aggregator display window per gallery | 30 days per aggregator (Aggregator MOU §4.4, Artist MOU §18.2). |
| Overall aggregator channel window | 6 months total across all aggregators for a single piece (Artist MOU §18.1, §19.2). |
| Marketplace listing period | 6 months in one version, unlimited in another — **there's an inconsistency in the artist MOU §19.2 vs §19.3**, flagging below. |
| Artist initial free listing | 6 months from approval (Artist MOU §7.1). |
| Aggregator MOU term | 1 year, auto-renews unless 30-day non-renewal notice (Aggregator MOU §15). |
| Dispute resolution | 30-day good-faith discussion → arbitration (sole arbitrator, Hyderabad, English). (Both MOUs §17/§29) |
| Artist voluntary termination notice | 30 days (Artist MOU §24.3). |
| Aggregator return after 30-day display | Immediate on expiry or on Galleryzone request (Aggregator MOU §4.5). |

### Policies

| Question | Answer |
|---|---|
| Artist exclusivity | NOT absolute. Artist can promote independently (own IG, website) BUT must not divert active listings elsewhere OR circumvent Galleryzone for buyers introduced through Galleryzone. (Artist MOU §9.2, §9.5) |
| Off-platform sale during active listing | Prohibited for the specific piece actively listed/with an aggregator. Breach → suspension or termination. (Artist MOU §9.4) |
| Damage / loss handling | Clause 10 of Artist MOU + Clause 7 of Aggregator MOU: notify Galleryzone + preserve evidence → condition audit → allocate cost to responsible party → payment within 15 business days. Independent assessor if disputed (fee shared 50/50). |
| Insurance | Galleryzone does NOT arrange insurance (Artist MOU §10.1). Each party responsible per the audit. |
| Aadhaar / KYC for aggregator | Direct admin review (NOT DigiLocker). Artist uses DigiLocker. |
| Return on marketplace cancel | Handled per Galleryzone's buyer refund policy + applicable law. If cancelled/refunded/reversed/chargeback → settlement adjusted or recovered. (Artist MOU §35; Aggregator MOU §24) |
| Pre-existing damage disclosure | Artist must disclose before dispatch. (Artist MOU §10.8) |
| Minimum pricing | 130% of Artist Price (30% markup). Floor/ceiling not specified. |
| Resale listings open? | MOU references the mechanism (Artist MOU §25) — client must still confirm launch date. |

### Materials & operations

| Question | Answer |
|---|---|
| NFC / QR tag integration | Artist affixes per Galleryzone instructions, usually behind artist signature on back-left of the artwork (Artist MOU §4.3, §4.4). |
| Who owns the artwork during consignment | Artist retains legal ownership throughout — aggregator and Galleryzone have custody only (Artist MOU §14; Aggregator MOU §3). |
| Packaging materials | Artist must include: COA, display accessories, hangers, display card, NFC sticker/device, QR label, framing requirements (Artist MOU §8.2). Aggregator must preserve original packaging on return (Aggregator MOU §10.4-10.6). |
| CCTV at aggregator premises | 24/7 active CCTV, 60-day retention of footage (Aggregator MOU §4.10-4.11). |
| Reproductions / digital prints | Artist retains copyright, can commercially exploit as digital prints, merchandise, derivative works — BUT cannot physically recreate the sold original artwork at same dimensions/specifications (Artist MOU §16.3-16.5). |

### Support / legal

| Question | Answer |
|---|---|
| Governing law | Indian law, arbitration in Hyderabad, courts of Hyderabad for interim relief (both MOUs §§17/29, §§45/39). |
| Data protection law | DPDP Act 2023 (Artist MOU §27.2; Aggregator MOU §19.2). |
| Entity name | Galleryzone Private Limited. |
| Office / jurisdiction | Hyderabad, Telangana. |
| Dispute escalation | Written notice → 30-day good faith → single arbitrator → Hyderabad. |

---

## Part B — Still unknown, send to client

Cut from 55 items to **22 real gaps**. These are blocking only where marked 🔴.

### 🔴 Launch-blockers (money + compliance correctness)

1. **TDS rate for artists.** Plan doc §4.2 says "assume 0.1% u/s 194-O" with threshold exemption. MOU §34.3 says Galleryzone deducts "as required by law" but doesn't commit a rate. **What's the current rate for GSTIN-holders vs non-GSTIN?** What's the annual turnover threshold? 1% with PAN / 5% without PAN as of FY 2026-27?
2. **Delivery deposit formula for aggregator reservations.** Code currently shows variable amounts (₹25–₹2500 seen). MOU §11.1–11.5 says deducted from wallet or final settlement but doesn't specify the formula. **Is it live Shiprocket quote, or a fixed table, or per-km?**
3. **Minimum artwork price.** Is there a floor? If yes, what and why (handling cost coverage?). If no, explicit confirmation.
4. **Maximum artwork price.** Do artworks above ₹X need special admin review (e.g. ₹5L, ₹10L)? Current code has no ceiling.
5. **Marketplace listing period — 6 months or unlimited?** Artist MOU has contradictory clauses: §19.2 says 6 months max, §19.3 says unlimited. One of these must go.
6. **Artist penalty for off-platform sale during active listing.** MOU §9.4-9.5 prohibits but doesn't name the penalty. Code has a `EXTERNAL_SALE_PENALTY_RATE` constant — client should confirm this %.
7. **Convenience fee %.** Not in MOUs. Code uses ~0.1%. Client to confirm rate + whether 18% service GST applies on top.

### 🟡 UX / policy decisions (not blocking launch)

8. **Return window for marketplace buyers.** MOU §35 refers to Galleryzone's return policy but that policy doesn't exist as a document yet. Who pays return shipping? Condition requirements? Refund timeline?
9. **Damage-in-transit claim process from buyer's side.** Shiprocket insurance is implied but the customer-facing process ("photograph everything within 48 hours") isn't in any document. Client to finalise.
10. **Lost-in-transit resolution.** No document covers what happens if parcel never arrives.
11. **COD (cash on delivery).** Not in MOUs. Code is prepaid-only. Permanent position?
12. **International shipping.** Not in MOUs. Permanent India-only or planned?
13. **Multi-piece single checkout.** Code treats each artwork as separate order. Is this intentional or will it change?
14. **Gifting feature.** Not in MOUs, not in code. Client to confirm.
15. **Referral program.** Not in MOUs, not in code. Client to confirm.
16. **Hindi / regional language support.** Not planned in MOUs or code.
17. **B2B / bulk order flow for corporates.** Artist MOU §9.1 lists "corporate sales, institutional sales" as a channel. Is there a dedicated flow or does it go through the same marketplace path?

### 🟢 Support / ops contact details (easy fills)

18. **Official support email address.** Nothing published yet (admin console uses noreply@…).
19. **Official support phone / WhatsApp.** Yes or no? If no, say "email only".
20. **Support hours.** E.g. Mon–Fri 10am–7pm IST.
21. **Grievance officer details** (required by Indian e-commerce rules for Consumer Protection (E-Commerce) Rules 2020) — name, email, phone.
22. **Office / correspondence address.** MOU is executable but public address for formal notices is not published — needs to be on `/contact` page.

---

## Part C — Documents that MOU references but we don't have

These aren't questions to the client — they're documents the MOU mentions as governing. They must exist before launch:

- **Buyer / return / refund policy** (Artist MOU §35.1, Aggregator MOU §24.1 both refer to it as "Galleryzone's applicable buyer/return/refund policies")
- **Privacy policy** (Artist MOU §27.7 refers to "Galleryzone's then-current privacy policy")
- **Subscription plan terms** (Artist MOU §7.5 — subscription "communicated through the platform or official communication channels")
- **Operational packaging guide** (Artist MOU §13 refers to "Galleryzone's packaging and shipping standards" but no doc link)
- **Pricing framework / curation guide** (Aggregator MOU §6.3 refers to "Galleryzone's pricing framework" for Listed Selling Price)
- **Appreciation benchmark note** — Artist MOU §25.5 mentions 30% appreciation benchmark as "potential sale value" and NOT artist entitlement. This needs to be in buyer-facing material so investor expectation is calibrated.

---

## What to send the client (template)

Copy-paste:

> Hi [Client],
>
> I went back through our two signed MOUs (Artist v2026.4 and Aggregator v2026.4) and they answer most of the earlier gap list — commission tiers, advance %, settlement windows, resale royalty, etc. Attached is the refined list.
>
> Only **7 launch-blockers** left (Part B §1–7 in the attached). Rough answers at this stage are fine — I'll finalise later. Especially need:
>   - Current TDS rates (1%/5%?)
>   - Delivery-deposit formula
>   - Min/max artwork price
>   - External-sale penalty %
>   - Resolve the artist-MOU marketplace-listing inconsistency (6 months §19.2 vs unlimited §19.3)
>
> The second-tier items (§8–17) can ship as "contact support" for now.
>
> Also attaching Part C — six policy documents the MOUs reference but we haven't drafted yet. Needed before public launch.
>
> Thanks!

Attach this doc.
