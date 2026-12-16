# frontend-art — galleryzone.art

Standalone Next.js app for **Oeuvre**, the self-custody collector platform.
Separate Vercel project from `frontend-web/` (galleryzone.in) so the two
products can deploy, scale, and evolve independently.

## Status

Phase 1 scaffolding — just enough for Vercel to detect this as a Next.js
project and deploy a placeholder landing page. The real surface
(marketing, auth, dashboard, artwork add wizard, NFC link, transfers,
public passport) lands in **Phase 3** of the [Oeuvre
plan](../docs/OEUVRE_PLAN.md).

Backend endpoints this app will call are already shipped — see
`/v2/oeuvre/*` in `../backend/apps/api/src/oeuvre.controller.ts`.

## Local dev

```bash
cd frontend-art
npm install
npm run dev
# → http://localhost:3100
```

Reads the repo-root `.env` for `NEXT_PUBLIC_*` values, same as
`frontend-web/`.

## Deploy

Deploys to Vercel as a **separate project** from `frontend-web/`:

- Vercel project: `galleryzone-art`
- Root directory: `frontend-art/`
- Framework preset: Next.js (auto-detected)
- Build command: default (`next build`)
- Install command: default (`npm install`)
- Production domain: `galleryzone.art`

Environment variables to set in Vercel project settings (copy from the
`galleryzone-web` project — same Firebase, same API):

- `NEXT_PUBLIC_SITE_URL` → `https://galleryzone.art`
- `NEXT_PUBLIC_API_URL` → the Railway backend URL (same as `.in`)
- `NEXT_PUBLIC_FIREBASE_*` → same as `.in` (same Firebase project)

Firebase Auth → Authorized Domains must include `galleryzone.art`.
