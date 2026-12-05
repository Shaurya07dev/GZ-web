# Backend handover, 5 Dec 2026

The app and the website changed in the client round of 5 Dec 2026. Only one item needs the backend: **the art form on certificates and display cards.** Everything else is already in the frontends.

## 1. Art form on certificates and display cards (deploy needed)

**Problem.** A buyer's certificate (COA) and the public "FOR SALE" display card printed the category ("Painting") as the Art Form. They should print the art form the artist chose, for example "Madhubani (Mithila) Painting".

**Cause.** The public artwork view the buyer side reads did not include `artworkType`.

**What changed (already in this branch, needs review and a deploy):**

| File | Change |
|---|---|
| `backend/packages/db/src/public-artworks.ts` | `PublicArtworkView` adds `artworkType: string \| null`; `toPublicView` sets `artworkType: artwork.artworkType ?? null` |
| `backend/packages/db/src/public-artworks.check.ts` | fixture adds `artworkType: null` |
| `backend/packages/contracts/src/artwork-dto.ts` | `CustomerArtworkDto` adds `artworkType?: string \| null` |

The field is new and nullable, so older app builds simply ignore it.

**How the frontends print it** (`coaFieldRows` in `frontend-web/features/coa/coa-pdf.ts`, `coaArtForm` in `mobile/lib/features/coa/coa_pdf.dart`):

```text
artworkType empty or "Other"  → the category, made readable ("mixed-media" → "Mixed media")
certificate:  "Bihar: Madhubani (Mithila) Painting" → "Madhubani (Mithila) Painting"   (one short line, region dropped)
display card: "Bihar: Madhubani (Mithila) Painting" as it is                            (two lines, region kept)
```

**To do:**

- [ ] Review the three backend files above.
- [ ] `cd backend && npm run -s check:types` (passed on 5 Dec 2026).
- [ ] Deploy the backend.
- [ ] Check it: open a sold artwork's passport as a buyer, and open the public `/verify/<id>` page. The certificate's Art Form and the display card's Art Form should both show the chosen art form, not "Painting".
- [ ] Optional: artworks saved before the art-form field existed have no `artworkType`, so they keep showing the category. Back-fill them only if the client asks.

## 2. Nothing else

None of the following needs any backend work:

- the display card's new font (Playfair Display Black for "FOR SALE" and "Galleryzone") and the capital "A" in "Art that connects, culture that inspires";
- the backgrounds, launcher icon, opening quote, sunrays and the Google button;
- the help assistant. It is a demo that answers from a fixed FAQ list in the app and makes no network calls. If it is to become a real AI assistant later, that will need a backend endpoint, which has not been designed yet.
