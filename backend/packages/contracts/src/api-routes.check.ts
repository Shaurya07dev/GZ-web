// Run: node --experimental-strip-types packages/contracts/src/api-routes.check.ts

import assert from "node:assert/strict";
import { apiRoutes } from "./api-routes.ts";

const seen = new Set<string>();
for (const route of apiRoutes) {
  const key = `${route.method} ${route.path}`;
  assert.ok(!seen.has(key), `duplicate route: ${key}`);
  seen.add(key);
  assert.ok(route.summary.length > 0, `${key} is missing a summary`);
  // /v1/* for the marketplace API, /v2/oeuvre/* for the sibling
  // self-custody product (galleryzone.art, Phase 1 landed 15 Dec 2026).
  // Both prefixes are valid; the /v2/ tree is kept distinct so marketplace
  // and Oeuvre can evolve independently without versioning churn.
  assert.ok(
    route.path.startsWith("/v1/") || route.path.startsWith("/v2/oeuvre/"),
    `${key} must be under /v1/ or /v2/oeuvre/`,
  );
}

console.log(`packages/contracts/api-routes.ts: ${apiRoutes.length} routes, all unique, all under /v1/ or /v2/oeuvre/`);
