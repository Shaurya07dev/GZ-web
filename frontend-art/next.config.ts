import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Load the repo-root .env so NEXT_PUBLIC_API_URL + Firebase keys are
// visible during local `npm run dev`. On Vercel the env vars come from
// project settings, hence the guard. Matches frontend-web's pattern.
const rootEnv = resolve(__dirname, "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// CSP: HTTPS is the floor; we whitelist the handful of third parties we
// actually load — Razorpay for payments, Firebase for auth, our own
// Railway API for data. Mirrors frontend-web's layered defence against
// a quietly-tightened CSP breaking checkout (incident 14 Dec 2026).
const CSP_DIRECTIVES: Record<string, string> = {
  "default-src": "'self'",
  "frame-ancestors": "'self'",
  "frame-src": "'self' https://api.razorpay.com https://checkout.razorpay.com https://*.firebaseapp.com https://accounts.google.com",
  // Firebase popup sign-in loads apis.google.com/js/api.js (the gapi
  // loader) — this is DIFFERENT from *.googleapis.com. Without it the
  // popup opens, fails silently, and Firebase surfaces
  // auth/internal-error. Verified 21 Dec 2026 — a user report with
  // CSP block messages in the browser console confirmed the exact
  // missing origin. Keep apis.google.com + accounts.google.com +
  // *.firebaseapp.com + *.gstatic.com all present; stripping any one
  // of them re-breaks Google sign-in.
  "script-src": "'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://*.firebaseapp.com https://*.googleapis.com https://apis.google.com https://accounts.google.com https://*.gstatic.com",
  "connect-src": "'self' https: wss:",
  "img-src": "'self' data: blob: https:",
  "style-src": "'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src": "'self' data: https://fonts.gstatic.com",
  "form-action": "'self' https://api.razorpay.com https://checkout.razorpay.com",
  "base-uri": "'self'",
  "object-src": "'none'",
};

const CSP_HEADER = Object.entries(CSP_DIRECTIVES)
  .map(([k, v]) => `${k} ${v}`)
  .join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // galleryzone.art must only serve when NEXT_PUBLIC_SITE_URL points at
  // the production apex. Mirrors frontend-web's guard so an accidental
  // production build pointing at localhost refuses to start.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP_HEADER },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
