// BH-24: no token, body or personal identifier leaves with a Sentry event. No
// emulator needed; it sits here so `npm run test:emulator` runs it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { scrubEvent } from "./sentry-scrub.ts";

test("the request's credentials, body and query are removed", () => {
  const event = scrubEvent({
    request: {
      method: "POST",
      url: "https://api.test/v1/auth/register?email=ravi%40example.test",
      headers: { authorization: "Bearer a.b.c", cookie: "s=1", "x-razorpay-signature": "ff", "user-agent": "app/1" },
      cookies: { s: "1" },
      query_string: "email=ravi%40example.test",
      data: '{"password":"hunter2","phone":"9876543210"}',
    },
    user: { ip_address: "1.2.3.4", id: "u1" },
    spans: [{ data: { "http.request.header.authorization": "Bearer x", "http.request.body.data": "{}", "url.query": "a=1", "http.method": "POST" } }],
  });
  assert.deepEqual(event.request, { method: "POST", url: "https://api.test/v1/auth/register", headers: { "user-agent": "app/1" } });
  assert.deepEqual(event.user, { id: "u1" });
  assert.deepEqual(event.spans, [{ data: { "http.method": "POST" } }]);
});

test("identifiers inside messages, breadcrumbs and extras are masked", () => {
  const event = scrubEvent({
    exception: { values: [{ value: "Document already exists: uniqueIdentifiers/email:ravi@example.co.in and +91 98765 43210" }] },
    breadcrumbs: [{ message: "pan ABCDE1234F gstin 36ABCDE1234F1Z5 aadhaar 1234 5678 9012" }],
    extra: { url: "/v1/x?phone=9876543210", header: "Bearer eyJhbGciOi.eyJzdWIiOi.sig" },
  });
  assert.equal(event.exception.values[0]!.value, "Document already exists: uniqueIdentifiers/email:[email] and [phone]");
  assert.equal(event.breadcrumbs[0]!.message, "pan [pan] gstin [gstin] aadhaar [aadhaar]");
  assert.deepEqual(event.extra, { url: "/v1/x", header: "[token]" });
});

test("ids, amounts and versions are left alone", () => {
  const text = "order 8fJq2kLm9876543210abc paid 1000000 paise, trace 9f86d081884c7d659a2feaa0c55ad015 at node_modules/@sentry/node 10.74.0";
  assert.equal(scrubEvent({ message: text }).message, text);
});
