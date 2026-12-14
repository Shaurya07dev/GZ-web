// Guard against a future "tighten CSP" commit silently removing a
// Razorpay-required entry and breaking checkout with the exact 14 Dec
// 2026 incident symptom: payment captured server-side, buyer bounced to
// the Review step because the postMessage from api.razorpay.com -> us
// was blocked. Reads next.config.ts as text and asserts the header
// carries every required token. Pure string parsing; no Next runtime.
//
// Run from frontend-web/:  node --experimental-strip-types lib/csp.check.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const text = readFileSync(resolve(import.meta.dirname, "..", "next.config.ts"), "utf8");

// The require list. Each entry is a (directive, token) pair that MUST
// appear in the CSP header value. If Razorpay adds a new host in the
// future that breaks checkout, drop it here and fail CI until the
// header is updated.
const REQUIRED: Array<[directive: string, token: string, reason: string]> = [
  // The anti-clickjack we started with -- stays locked to 'self'.
  ["frame-ancestors", "'self'", "anti-clickjack"],

  // Razorpay-side iframes the SDK injects or redirects into.
  ["frame-src", "https://*.razorpay.com", "Razorpay checkout + 3DS iframe"],
  ["frame-src", "https://checkout.razorpay.com", "Razorpay SDK handler iframe"],
  ["frame-src", "https://api.razorpay.com", "Razorpay API callback iframe"],

  // Script sources -- the checkout.js SDK is served from checkout.razorpay.com.
  ["script-src", "https://checkout.razorpay.com", "Razorpay checkout.js SDK"],
  ["script-src", "https://*.razorpay.com", "Razorpay SDK sub-resources"],

  // Network. The SDK polls api.razorpay.com and ships telemetry to
  // lumberjack.razorpay.com; without the latter Razorpay logs spam the
  // browser console and some flows stall waiting on their analytics
  // consent post.
  ["connect-src", "https://api.razorpay.com", "Razorpay REST calls"],
  ["connect-src", "https://*.razorpay.com", "Razorpay sub-API endpoints"],
  ["connect-src", "https://lumberjack.razorpay.com", "Razorpay SDK telemetry"],

  // Firebase -- orthogonal to Razorpay but part of the same CSP block;
  // losing these breaks auth + Firestore and every page.
  ["connect-src", "https://*.googleapis.com", "Firebase Auth + Firestore"],
  ["connect-src", "https://securetoken.googleapis.com", "Firebase token refresh"],
];

// Pull the CSP header value block out of next.config.ts.
const cspMatch = text.match(/"Content-Security-Policy",\s*value:\s*\[([\s\S]*?)\]\.join/);
assert.ok(cspMatch, "next.config.ts: Content-Security-Policy header block not found");
const cspBody = cspMatch[1]!;

for (const [directive, token, reason] of REQUIRED) {
  // Match any line like `"<directive> ... <token> ..."` with either single
  // or double quotes around the whole line.
  const linePattern = new RegExp(`"[^"]*\\b${directive}\\b[^"]*"`);
  const lineMatch = cspBody.match(linePattern);
  assert.ok(
    lineMatch,
    `CSP missing directive "${directive}" entirely. Required for: ${reason}`,
  );
  assert.ok(
    lineMatch[0].includes(token),
    `CSP directive "${directive}" is missing "${token}". Required for: ${reason}\nFull line: ${lineMatch[0]}`,
  );
}

console.log(`frontend-web/next.config.ts: Content-Security-Policy carries all ${REQUIRED.length} Razorpay + Firebase required entries`);
