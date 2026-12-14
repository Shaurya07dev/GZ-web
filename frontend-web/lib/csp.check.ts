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

  // Network. connect-src is intentionally https: (any HTTPS target) so
  // Razorpay API + Firebase + presigned-PUT uploads to any bucket domain
  // all work without CSP edits every time infra moves. The presigned
  // URL's own HMAC gates writes; CSP wouldn't add real security here.
  // Guard the "allow HTTPS at all" token so a future tightening pass
  // can't quietly reduce it below what the upload + checkout need.
  ["connect-src", "https:", "Razorpay API + Firebase + presigned-PUT uploads"],
];

// Pull the CSP header value block out of next.config.ts. Each directive
// lives in its own quoted string inside an array; strip comments and
// whitespace between strings, then pull out each quoted segment.
const cspMatch = text.match(/"Content-Security-Policy",\s*value:\s*\[([\s\S]*?)\]\.join/);
assert.ok(cspMatch, "next.config.ts: Content-Security-Policy header block not found");
const cspBody = cspMatch[1]!;
// Extract every quoted string inside the array (each is one directive line).
const directiveLines = [...cspBody.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

for (const [directive, token, reason] of REQUIRED) {
  const line = directiveLines.find((l) => new RegExp(`\\b${directive}\\b`).test(l));
  assert.ok(
    line,
    `CSP missing directive "${directive}" entirely. Required for: ${reason}`,
  );
  // "https:" (the scheme-source) needs a wordish check because includes()
  // would also match "https://foo.com". Everything else is literal.
  const has = token === "https:"
    ? /(?:^|\s)https:(?=\s|$)/.test(line)
    : line.includes(token);
  assert.ok(
    has,
    `CSP directive "${directive}" is missing "${token}". Required for: ${reason}\nFull line: ${line}`,
  );
}

console.log(`frontend-web/next.config.ts: Content-Security-Policy carries all ${REQUIRED.length} Razorpay + Firebase required entries`);
