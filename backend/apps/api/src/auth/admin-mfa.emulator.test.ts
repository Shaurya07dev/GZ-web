// BH-24: who must have signed in with a second factor. No emulator needed; it
// sits here so `npm run test:emulator` runs it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { lacksSecondFactor } from "./admin-mfa.ts";

test("admin and platform_admin accounts need a second factor once it is required", () => {
  assert.equal(lacksSecondFactor({ role: "admin" }, false, true), true);
  assert.equal(lacksSecondFactor({ role: "artist", roleGrants: ["platform_admin"] }, false, true), true);
  assert.equal(lacksSecondFactor({ role: "admin" }, true, true), false);
  assert.equal(lacksSecondFactor({ role: "artist", roleGrants: [] }, false, true), false);
});

test("nobody is refused while the switch is off", () => {
  assert.equal(lacksSecondFactor({ role: "admin" }, false, false), false);
});
