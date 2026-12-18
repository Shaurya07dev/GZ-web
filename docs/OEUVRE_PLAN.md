# Oeuvre — self-custody collector platform

Plan of record for `galleryzone.art`, the sibling site to `galleryzone.in`.
"Oeuvre" (ˈəːvr(ə), the body of an artist's work) is the user-facing name
for the role; `oeuvre` is also the internal role value on `UserDoc.role`.

Captured 13 Dec 2026 based on owner answers that evening. Any time this
file disagrees with the owner's latest word, the owner wins — update
this file to match.

## 1. What the product is

A private self-custody dashboard. A user signs in, lists an artwork they
already own, links an NFC tag to it, downloads a Certificate of
Authenticity for it, and can transfer ownership to another Oeuvre user.
No marketplace, no shop, no pricing, no checkout, no artist/aggregator
flows, no admin approval on listings.

The only thing on sale here is **ownership provenance**: scanning the
NFC tag resolves to a public passport page showing the artwork + current
owner's display name + the chain of past owners.

### Scope decisions (locked in)

| Area | Decision |
|---|---|
| UI label for role | **Oeuvre** |
| DB role value | `oeuvre` |
| Firebase | **Same project as marketplace**; data separated by `oeuvre_*` collection prefix + security rules |
| Visibility | **Private collection** — owner sees their list; public only through NFC/QR scan → passport page |
| Transfer target | **Must have an Oeuvre account**; invite by email/phone if not; transfer waits until accept |
| KYC / forgery | **Self-declared**, no admin review, COA says "declared by [display name]" + disclaimer |
| Role overlap | Existing .in users can add Oeuvre mode to their account; a fresh signup on .art is Oeuvre-only |
| Payment | Free for now. NFC tag procurement is on the user (bring your own tag or we sell separately) |

## 2. Platform wiring (shared with marketplace)

Nothing new to pay for:

- **Firebase**: same project (`galleryzone-prod`), new collections prefixed `oeuvre_`
- **Auth**: Google OAuth + email/password + forgot password (reuse marketplace's Firebase Auth setup; enable Google on `galleryzone.art` as an authorized domain)
- **Phone verification**: reuse the WhatsApp OTP flow (same template, same Railway env)
- **Backend API**: same Railway service; new route tree under `/v2/oeuvre/*` (v2 to signal a parallel product, not a version bump of v1)
- **Email**: reuse the mail module; new templates under the same catalogue
- **Storage**: reuse the existing GCS bucket; folder prefix `oeuvre/{userId}/...`
- **PDF rendering**: reuse `invoice-pdf.ts`'s pdfkit helpers for the COA PDF (seller block swapped for "Self-declared by [user]" + GalleryZone-registry stamp)
- **Admin dashboard**: new section under existing `/admin` — not a separate login

New things to set up (owner action):

- [ ] **Vercel project** `galleryzone-art` pointed at `frontend-art/` folder in this repo
- [ ] **Domain**: `galleryzone.art` DNS → Vercel
- [ ] **Firebase Auth**: add `galleryzone.art` to authorized domains; enable Google if not already enabled
- [ ] (Optional) NFC tags: order NTAG 213 chips if stock is low; same spec as .in

## 3. Data model

All new; nothing on the marketplace side is modified except the
`UserDoc.role` enum expands to include `oeuvre`.

### `users` (existing, extended)

Add `oeuvre` to the role enum. Existing marketplace users opting in get
a `roles: ["artist", "oeuvre"]` array on top of their primary `role`
field. (Primary role unchanged; the array signals "also allowed to use
X".) Multi-role users switch modes with a chip in the app header.

### `oeuvre_artworks`

A single artwork a user has listed.

```ts
{
  ownerId: string;              // user who currently owns it
  title: string;
  description: string;          // free text
  artForm: string;              // Painting | Sculpture | Photography | Mixed | ...
  medium: string;               // "Oil on canvas, 24" x 36""
  dimensions: string;
  weightKg: number | null;      // optional, used for future shipping on transfer
  photoPaths: string[];         // GCS paths
  passportId: string;           // issued at creation; stable even after transfer
  hasNfc: boolean;              // true once linked
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### `oeuvre_passports`

Public read, keyed by `passportId`. What the NFC scan resolves to.

```ts
{
  artworkId: string;
  currentOwnerId: string;
  currentOwnerDisplayName: string;  // denormalised; refreshed on transfer
  chain: Array<{                     // past owners, oldest first
    userId: string;
    displayName: string;
    sinceAt: Timestamp;
    untilAt: Timestamp | null;      // null on the current owner
  }>;
}
```

### `oeuvre_nfc`

Server-only. Private half of the tag state. Mirror of marketplace
`artworkNfc`.

```ts
{
  tagUid: string | null;
  linkedAt: Timestamp | null;
  lockedAt: Timestamp | null;
  reminder48hAt: Timestamp | null;    // reuse the three-stage cadence
  reminder5dAt: Timestamp | null;
  reminder7dAt: Timestamp | null;
}
```

### `oeuvre_transfers`

```ts
{
  artworkId: string;
  fromUserId: string;
  toContact: { email: string | null; phone: string | null };
  toUserId: string | null;            // populated once recipient is matched
  status: "pending" | "accepted" | "rejected" | "expired" | "cancelled";
  initiatedAt: Timestamp;
  decidedAt: Timestamp | null;
  reason: string | null;
  expiresAt: Timestamp;                // 30 days
}
```

## 4. API surface (`/v2/oeuvre/*`)

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/v2/oeuvre/enable` | any signed-in | Add `oeuvre` to existing account's roles array |
| GET | `/v2/oeuvre/me` | oeuvre | Profile + quick stats (artwork count, pending transfers) |
| GET | `/v2/oeuvre/artworks` | oeuvre | My artworks, newest first |
| POST | `/v2/oeuvre/artworks` | oeuvre | Create artwork |
| GET | `/v2/oeuvre/artworks/:id` | oeuvre (owner) | One artwork's full detail |
| PATCH | `/v2/oeuvre/artworks/:id` | oeuvre (owner) | Edit metadata; refused once linked+locked (chain integrity) |
| DELETE | `/v2/oeuvre/artworks/:id` | oeuvre (owner) | Only when no NFC is linked |
| POST | `/v2/oeuvre/artworks/:id/photos/upload-url` | oeuvre (owner) | Presigned PUT URL for a photo |
| POST | `/v2/oeuvre/artworks/:id/nfc/link` | oeuvre (owner) | Writes tag UID after browser-side WebNFC write |
| POST | `/v2/oeuvre/artworks/:id/nfc/lock` | oeuvre (owner) | Final lock |
| GET | `/v2/oeuvre/artworks/:id/coa.pdf` | oeuvre (owner) | COA PDF stream |
| POST | `/v2/oeuvre/transfers` | oeuvre (owner) | Initiate transfer |
| GET | `/v2/oeuvre/transfers` | oeuvre | Both incoming + outgoing |
| POST | `/v2/oeuvre/transfers/:id/accept` | oeuvre (recipient) | Accept; shifts artwork + passport ownership |
| POST | `/v2/oeuvre/transfers/:id/reject` | oeuvre (recipient) | Reject |
| POST | `/v2/oeuvre/transfers/:id/cancel` | oeuvre (sender) | Cancel while pending |
| GET | `/v1/verify/oeuvre/:passportId` | public | The scan-to-view passport page |

Reuses:
- Firebase Auth, roles guard, request-id middleware, throttler, zod validation pipe
- Email module (new templates: transfer-initiated, transfer-accepted, transfer-rejected, invite-to-join, COA-ready, nfc-lock-reminder-oeuvre)
- GCS presigned PUT flow from `profile.controller.ts`
- `renderCoaPdf` adapted for self-declared provenance

## 5. Web app (`galleryzone.art` / `frontend-art/`)

Standalone Next.js app in a new folder, separate Vercel project. Shares
nothing with `frontend-web/` to keep the marketplace site decoupled. UI
is intentionally sparse: this is a utility, not a destination.

### Pages

- `/` — marketing one-pager + big "Sign in / Create account" CTA
- `/login`, `/signup`, `/forgot-password` — Firebase Auth flows
- `/oeuvre` — dashboard: your artworks (grid) + pending transfers banner
- `/oeuvre/new` — add-artwork wizard (3 steps: photos → metadata → confirm)
- `/oeuvre/[artworkId]` — detail: photos, metadata, NFC status, COA download, Transfer button
- `/oeuvre/[artworkId]/link-nfc` — WebNFC write step (Android Chrome only; iOS/other → "Use the app")
- `/oeuvre/[artworkId]/transfer` — initiate transfer form
- `/oeuvre/transfers/[id]` — decide on an incoming transfer
- `/verify/oeuvre/[passportId]` — public passport page (readable on any device)

### Shared with marketplace

Nothing in `frontend-web/` is touched. The Oeuvre site is its own
Next.js app. Visually themed with the same brand, but no shared
components — if we need `Button`, we copy it (small cost; big isolation
win).

## 6. Mobile app

One mobile app, two product surfaces. Login screen gets a fourth entry
chip below the existing three roles:

```
[ Artist ]  [ Aggregator ]  [ Customer ]
              [ Oeuvre ]
```

Signing in with Oeuvre role lands the user in a new `OeuvreHome`
screen group that mirrors the web site: artwork list → detail → NFC
link (iOS CoreNFC + Android NFC API, both available in Flutter via
`nfc_manager`) → COA PDF viewer → transfer wizard.

Existing multi-role users (e.g. an artist who also opted into Oeuvre) see
a mode switcher in the header.

## 7. Admin

New `/admin/oeuvre` section:

- **Users** — list of users with `oeuvre` role; quick-link to their artworks
- **Artworks** — all oeuvre artworks, newest first; per-artwork view with photos + ownership chain; admin can force-unlink NFC on a reported stolen tag (writes audit log, invalidates passport until re-linked)
- **Transfers** — audit log: every pending/accepted/rejected transfer, with timestamps and parties
- **Reports** — a user can report an artwork as not-theirs-claimed; triage queue for admin

## 8. Security rules sketch

```
match /oeuvre_artworks/{id} {
  allow read: if request.auth != null
    && resource.data.ownerId == request.auth.uid
    && "oeuvre" in get(/databases/$(database)/documents/users/$(request.auth.uid)).data.roles;
  allow write: if false; // backend only
}
match /oeuvre_passports/{id} {
  allow read: if true;           // public
  allow write: if false;         // backend only
}
match /oeuvre_nfc/{id} {
  allow read, write: if false;   // backend only
}
match /oeuvre_transfers/{id} {
  allow read: if request.auth != null
    && (resource.data.fromUserId == request.auth.uid
        || resource.data.toUserId == request.auth.uid);
  allow write: if false;
}
```

All reads/writes go through the API — same discipline as the
marketplace.

## 9. Delivery phases

| Phase | Scope | Est |
|---|---|---|
| **1. Foundation** | Doc shapes, role enum extension, security rules, `enable` endpoint, admin seed, audit-log entries | 0.5 day |
| **2. Backend API** | All `/v2/oeuvre/*` routes, email templates, COA renderer tweak, idempotent transfers | 1.5 days |
| **3. Web (`galleryzone.art`)** | New Vercel project, pages above, WebNFC write flow, auth integration | 2 days |
| **4. Mobile** | Oeuvre login chip, screen group, NFC link via `nfc_manager`, COA PDF viewer | 2 days |
| **5. Admin** | `/admin/oeuvre` surfaces + reported-artwork triage | 0.5 day |

Total ~6.5 days once the three in-flight marketplace PRs (#80, #81, #82)
are merged and verified live. Phases can be shipped PR-by-PR so the
owner QAs incrementally.

## 10. Day-one open questions

None blocking Phase 1, but we'll revisit before Phase 3:

- **Branding**: does `galleryzone.art` share the same wordmark as `.in` or get its own treatment? Default: same.
- **Pricing on NFC tags**: do we sell tags + ship, or leave the user to source their own NTAG 213? Default: user sources.
- **Tag-source trust**: a user could re-link a tag that was already linked on `.in` to an unrelated Oeuvre artwork. Decision needed: do we refuse linking of any UID that already exists in marketplace `artworkNfc`? Default: yes, refuse.
- **Chain-of-custody display** on the public passport page: show full chain of past owners, or just the most recent? Default: full chain.
- **COA language**: does the self-declared COA need the GSTIN/CIN footer? No — it's not a tax document. Default: drop both; keep company registry only.

## 11. Explicitly out of scope for launch

To keep the launch tight:

- No resale / marketplace crossover (an Oeuvre artwork cannot be listed for sale on `.in`)
- No sharing a tag across a marketplace artwork and an Oeuvre artwork (first linker wins)
- No admin approval workflow on Oeuvre artworks
- No KYC document upload for Oeuvre users
- No payment to GalleryZone by Oeuvre users — the product is free to use
- No API rate limit above the global per-account defaults
