import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// One .env for the whole repo, at the root (see /.env.example). Next only
// reads env files from its own directory, so load the root one here — this
// runs before NEXT_PUBLIC_* values are inlined at build time. Absent on
// Vercel (env vars come from the project settings there), hence the guard.
const rootEnv = resolve(__dirname, "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);


// Every QR code and NFC tag made in production carries the site address for
// good (lib/verify-url.ts). A production build whose address is local or plain
// http would print certificates that lead nowhere, so it stops here instead.
// Unset is fine: the public address is the default.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
if (process.env.VERCEL_ENV === "production" && siteUrl) {
  const { protocol, hostname } = new URL(siteUrl);
  if (protocol !== "https:" || hostname === "localhost" || /^(127|10|192\.168)\./.test(hostname)) {
    throw new Error(`NEXT_PUBLIC_SITE_URL must be the site's public https address in production, not "${siteUrl}".`);
  }
}

// Artwork images are served by the API (GET /v1/images/...) from the
// private storage bucket; next/image must be told it may optimise them.
const apiUrl = process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL) : null;

const nextConfig: NextConfig = {
  images: {
    remotePatterns: apiUrl
      ? [{ protocol: apiUrl.protocol.replace(":", "") as "http" | "https", hostname: apiUrl.hostname, pathname: "/v1/images/**" }]
      : [],
    // Object keys are immutable, so optimised variants can live for a long time.
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
  // Playwright's baseURL is 127.0.0.1 (more reliable than localhost for this
  // environment's curl/Playwright connectivity — see docs/TESTING_VERIFICATION_REPORT.md),
  // but `next dev`'s default cross-origin dev-asset protection only allows
  // "localhost" by default. Without this, every async chunk request (any
  // client component using next/dynamic, or split out by Turbopack — this
  // hit framer-motion and @base-ui/react in practice) 403s in the browser
  // even though curl on the same URL returns 200, because curl sends no
  // Origin header and skips the check entirely. Effect: pages render (SSR
  // HTML is unaffected) but are inert — no click/keyboard interaction works.
  // Requires a dev server restart to take effect (next.config.ts is not
  // hot-reloaded).
  allowedDevOrigins: ["127.0.0.1"],
  // Stops `next dev` adding an upgrade-reminder block of agent instructions to AGENTS.md
  // (and the matching reminders in the CLI). Watch advisories with `npm audit`.
  experimental: { agentUpgrade: false },
  // The Earnings pages used to live at .../wallet (client, 14 Nov 2026: no wallet wording anywhere).
  // Old bookmarks and emails already sent keep working.
  async redirects() {
    return [
      { source: "/dashboard/wallet", destination: "/dashboard/earnings", permanent: true },
      { source: "/aggregator/wallet", destination: "/aggregator/earnings", permanent: true },
    ];
  },
  // No other site may frame these pages (clickjacking an admin approval or a
  // checkout). 'self', not 'none': the help guides are same-origin iframes.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Three concerns on this one header (14 Dec 2026):
          //
          //   frame-ancestors 'self' = nobody frames US (anti-clickjack).
          //
          //   frame-src = who WE embed. Razorpay's checkout SDK injects an
          //     iframe pointing at *.razorpay.com (checkout, API, 3DS,
          //     redirect flows) and the UPI collect/intent path can hand
          //     off to any bank UPI PSP. The buyer's chosen UPI app is a
          //     NATIVE handoff (upi:// URL scheme, no iframe) -- the apps
          //     in the second group are only the browser-based wallets
          //     (PhonePe web, Paytm web, GPay web) that Razorpay's SDK
          //     sometimes embeds. A UPI app like Zapay / HDFC UPI / BHIM
          //     reaches us through the OS, never through an iframe.
          //
          //   script-src / connect-src / img-src = where the checkout
          //     SDK loads from, where it phones home for payment state,
          //     and where its small graphics come from. Without connect-
          //     src for *.razorpay.com, the SDK's own polling to Razorpay
          //     also 401s with a CSP block, same symptom as today.
          //
          // Paired with a check (packages/.../csp.check.ts) so CI fails if
          // any of these entries is removed by future "security tightening".
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "frame-ancestors 'self'",
              // Firebase popup sign-in loads Google's OAuth consent flow in
              // an iframe hosted on accounts.google.com and a sibling page
              // on *.firebaseapp.com — both must be in frame-src or the
              // popup opens, then silently fails with auth/internal-error
              // (18 Dec 2026 user report). pay.google.com + *.google.com
              // are Google Pay for Razorpay checkout.
              "frame-src 'self' https://*.razorpay.com https://api.razorpay.com https://checkout.razorpay.com https://*.phonepe.com https://*.paytm.com https://*.paytm.in https://pay.google.com https://*.google.com https://accounts.google.com https://*.firebaseapp.com",
              // Firebase popup auth loads apis.google.com/js/api.js (the
              // gapi loader) which is DIFFERENT from *.googleapis.com and
              // was blocked before the 18 Dec 2026 fix. Added alongside
              // accounts.google.com + *.firebaseapp.com which host the
              // same auth-helper iframe. Keep all three or Google sign-in
              // breaks again.
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.razorpay.com https://checkout.razorpay.com https://api.razorpay.com https://*.googletagmanager.com https://*.sentry-cdn.com https://*.firebaseio.com https://*.gstatic.com https://*.googleapis.com https://apis.google.com https://accounts.google.com https://*.firebaseapp.com",
              // Uploads go through presigned PUT URLs. The bucket domain is
              // determined by the Railway S3_ENDPOINT env (storage.googleapis
              // .com for GCS, *.r2.cloudflarestorage.com for R2, any custom
              // S3-compatible endpoint). We don't know the exact host at
              // build time, so allow any HTTPS target for connect-src -- the
              // presigned URL's HMAC signature is what actually gates writes,
              // not the CSP. Narrowing this would mean a CSP edit every time
              // storage moves; broadening it costs us no real security
              // because the server mints every URL.
              "connect-src 'self' https: wss: " + (process.env.NEXT_PUBLIC_API_URL ?? ""),
              "img-src 'self' data: blob: https: https://*.razorpay.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://*.razorpay.com",
              "font-src 'self' data: https://fonts.gstatic.com https://*.razorpay.com",
              "form-action 'self' https://*.razorpay.com",
              "base-uri 'self'",
              "object-src 'none'",
            ].join("; "),
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          // The website never uses the camera, microphone or location (no
          // getUserMedia / geolocation calls); NFC and QR scanning live in the app.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

// Source maps upload only when SENTRY_AUTH_TOKEN is present (Vercel env);
// otherwise this is a pass-through and the build never talks to Sentry.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  disableLogger: true,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
});
