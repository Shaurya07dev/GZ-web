# Backend handover, 5 Dec 2026

The app and the website changed in the client round of 5 Dec 2026. Two items need the backend: **the art form on certificates and display cards**, and **Google sign-in set-up before the store releases**. Everything else is already in the frontends.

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

## 2. Google sign-in before the Play Store and App Store releases

Google sign-in in the app works in code. It is **not yet ready for the store builds**: three things must be done first, otherwise "Continue with Google" fails for store users. Email and password sign-in is not affected.

**Play Store (Firebase setting, no code):** Android Google sign-in only works when the SHA-1 of the key that signed the app is registered in Firebase. Firebase currently has one fingerprint, `28:6D:9B:17:13:CE:AD:85:29:B0:3B:8B:65:45:DD:D1:2F:88:03:77`, and it is not known which key it belongs to. Test APKs built on the developer's machine are signed with `F3:D6:5C:CE:ED:FE:F7:9D:7B:CF:35:83:7A:34:59:10:B7:FD:2C:4D`, so Google sign-in fails on them today.

- [ ] Play Console → App integrity → App signing: copy the SHA-1 of the **app signing key** and of the **upload key**.
- [ ] Firebase → Project settings → Android app `com.galleryzone.app` → Add fingerprint: add both, plus `F3:D6:5C:CE:ED:FE:F7:9D:7B:CF:35:83:7A:34:59:10:B7:FD:2C:4D` for test APKs.
- [ ] Install a test APK and check that Google sign-in completes.

**App Store, 1 (code bug):** `mobile/ios/Runner/Info.plist` has no `CFBundleURLTypes` entry for Google. Without it, tapping Google on an iPhone fails or crashes.

- [ ] Add a URL type whose scheme is the `REVERSED_CLIENT_ID` from `mobile/ios/Runner/GoogleService-Info.plist` (`com.googleusercontent.apps.558316713525-hr9p7cnd1ljv74h6edt0jgo13tot66af`).

**App Store, 2 (likely rejection):** Apple's App Review Guideline 4.8 says an app that offers Google sign-in must also offer Sign in with Apple, or an equivalent that keeps the email private. The app has no Apple sign-in; it was dropped when the website removed its stub. Email and password does not count, because the app also offers Google.

- [ ] Decide: add Sign in with Apple (Apple Developer capability, Firebase Apple provider, the backend accepting the Apple identity, testing on a Mac or iPhone), **or** hide the Google button on iPhone for the first release.

## 3. Nothing else

None of the following needs any backend work:

- the display card's new font (Playfair Display Black for "FOR SALE" and "Galleryzone") and the tagline "Art that connects, Culture that inspires.";
- the backgrounds, launcher icon, opening quote, sunrays and the Google button;
- the help assistant. It is a demo that answers from a fixed FAQ list in the app and makes no network calls. If it is to become a real AI assistant later, that will need a backend endpoint, which has not been designed yet.
