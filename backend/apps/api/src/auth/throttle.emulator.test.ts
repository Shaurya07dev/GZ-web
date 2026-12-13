// BH-23: who a rate limit counts against. No emulator needed; it sits here so
// `npm run test:emulator` runs it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExecutionContext } from "@nestjs/common";
import { accountTracker } from "./throttle.ts";
import { Public } from "./roles.decorator.ts";

const route = (isPublic: boolean) => {
  const handler = () => {};
  if (isPublic) Public()(handler, "x", { value: handler });
  return { getHandler: () => handler, getClass: () => class {} } as unknown as ExecutionContext;
};
const request = (token?: string) => ({ ip: "1.2.3.4", headers: token ? { authorization: `Bearer ${token}` } : {} });
const verify = async (token: string) => {
  if (token === "forged") throw new Error("bad signature");
  return { uid: token };
};

test("a signed-in route counts per account, so people on one network don't share a limit", async () => {
  const track = accountTracker(verify);
  assert.equal(await track(request("alice"), route(false)), "uid:alice");
  assert.equal(await track(request("bob"), route(false)), "uid:bob");
});

test("public routes and unverifiable tokens count per address", async () => {
  const track = accountTracker(verify);
  assert.equal(await track(request("alice"), route(true)), "1.2.3.4", "a token buys no extra bucket on sign-up or OTP");
  assert.equal(await track(request("forged"), route(false)), "1.2.3.4");
  assert.equal(await track(request(), route(false)), "1.2.3.4");
});
