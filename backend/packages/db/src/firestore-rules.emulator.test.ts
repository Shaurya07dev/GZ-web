// BH-24: firestore.rules gives a signed-in client nothing private, whatever
// role its token claims. The role that counts is users/{uid}, read by the API.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();
const PROJECT = process.env.GCLOUD_PROJECT || "demo-gz-test";
const host = () => `http://${process.env.FIRESTORE_EMULATOR_HOST}`;

/** An unsigned ID token; the emulator accepts it as that signed-in user. */
function token(uid: string, claims: Record<string, unknown>): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ sub: uid, user_id: uid, aud: PROJECT, iat: 0, exp: 9_999_999_999, ...claims })}.`;
}

const staleAdmin = token("admin-1", { role: "admin", grants: ["platform_admin", "finance_admin"] });

async function status(path: string, method = "GET"): Promise<number> {
  const res = await fetch(`${host()}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method,
    headers: { authorization: `Bearer ${staleAdmin}`, "content-type": "application/json" },
    ...(method === "PATCH" ? { body: JSON.stringify({ fields: { x: { stringValue: "y" } } }) } : {}),
  });
  await res.arrayBuffer();
  return res.status;
}

const PRIVATE = [
  "users/admin-1", // even its own
  "users/someone/financial/data",
  "users/someone/kycDocuments/d1",
  "orders/o1",
  "payments/p1",
  "withdrawalRequests/w1",
  "rateConfigVersions/v1",
  "auditLog/a1",
  "artworks/a1/pricing/data",
  "somethingNew/x",
];
const PUBLIC = ["publicProfiles/someone", "artworks/a1", "artworks/a1/images/i1", "categories/c1", "artistReviews/r1"];

before(async () => {
  await resetDb();
  const content = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
  const res = await fetch(`${host()}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: "PUT",
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
  });
  assert.equal(res.status, 200, await res.text());
  await Promise.all([...PRIVATE, ...PUBLIC].map((path) => db.doc(path).set({ userId: "admin-1", customerId: "admin-1" })));
});
after(() => db.terminate());

test("a token claiming admin reads and writes nothing private", async () => {
  for (const path of PRIVATE) {
    assert.equal(await status(path), 403, `read ${path}`);
    assert.equal(await status(path, "PATCH"), 403, `write ${path}`);
  }
});

test("public catalog documents stay readable, and not writable", async () => {
  for (const path of PUBLIC) {
    assert.equal(await status(path), 200, `read ${path}`);
    assert.equal(await status(path, "PATCH"), 403, `write ${path}`);
  }
});
