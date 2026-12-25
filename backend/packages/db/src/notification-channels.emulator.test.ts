// Consent and once-only rules behind push, WhatsApp and the timed messages.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import { listFcmTokens, readNotificationPreferences, registerFcmToken, updateNotificationPreferences } from "./notification-preferences.ts";
import { digestWeek, dueRemittanceReminders, dueSetupReminders, dueWeeklyDigest, isDaytimeInIndia, nextSetupStep, setupStageFor } from "./reminders.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";
import { drainWhatsAppOutbox, enqueueWhatsApp, optInOnVerify, setWhatsAppByPhone, WHATSAPP_OUTBOX, type WhatsAppJob, type WhatsAppSendResult } from "./whatsapp-outbox.ts";

const db = getTestDb();
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => Timestamp.fromMillis(Date.now() - days * DAY);
const user = (uid: string, extra: Record<string, unknown> = {}) => db.collection("users").doc(uid).set({ email: `${uid}@example.test`, name: uid, role: "customer", status: "active", phone: "9876543210", phoneVerifiedAt: Timestamp.now(), createdAt: ago(30), ...extra });
const job: WhatsAppJob = { phone: "9876543210", body: { to: "919876543210" } };
const entry = async () => (await db.collection(WHATSAPP_OUTBOX).get()).docs[0]!.data();
const ok = async (): Promise<WhatsAppSendResult> => ({ ok: true, messageId: "wamid.1" });

beforeEach(resetDb);
after(() => db.terminate());

test("a changed preference is really saved, and leaves the others alone", async () => {
  await user("u1");
  await updateNotificationPreferences(db, "u1", { pushEnabled: false });
  await updateNotificationPreferences(db, "u1", { marketing: true });
  assert.deepEqual(await readNotificationPreferences(db, "u1"), { abandonedCart: true, marketing: true, weeklyDigest: false, pushEnabled: false, whatsappEnabled: false });
});

test("an opt-out saved under the old broken field name still counts", async () => {
  await db.doc("users/u1/profile/data").set({ "notificationPreferences.pushEnabled": false, "notificationPreferences.marketing": true });
  const prefs = await readNotificationPreferences(db, "u1");
  assert.deepEqual([prefs.pushEnabled, prefs.marketing], [false, false]);
});

test("confirming a phone switches WhatsApp on, but never over a no", async () => {
  await optInOnVerify(db, "u1");
  assert.equal((await readNotificationPreferences(db, "u1")).whatsappEnabled, true);
  await updateNotificationPreferences(db, "u1", { whatsappEnabled: false });
  await optInOnVerify(db, "u1");
  assert.equal((await readNotificationPreferences(db, "u1")).whatsappEnabled, false);
});

test("a WhatsApp message goes once ever, and the number is not kept", async () => {
  await user("u1");
  await optInOnVerify(db, "u1");
  assert.equal(await enqueueWhatsApp(db, { key: "order-paid/o1", uid: "u1", job }), true);
  await drainWhatsAppOutbox(db, ok, { gapMs: 0 });
  assert.equal(await enqueueWhatsApp(db, { key: "order-paid/o1", uid: "u1", job }), false, "a repeated webhook");
  assert.equal(await drainWhatsAppOutbox(db, ok, { gapMs: 0 }), 0);
  const sent = await entry();
  assert.deepEqual([sent.status, sent.job, sent.messageId], ["sent", null, "wamid.1"]);
});

test("STOP stops even a message already in the queue", async () => {
  await user("u1");
  await optInOnVerify(db, "u1");
  await enqueueWhatsApp(db, { key: "order-paid/o1", uid: "u1", job });
  assert.equal(await setWhatsAppByPhone(db, "919876543210", false), 1);
  await drainWhatsAppOutbox(db, async () => assert.fail("must not send"), { gapMs: 0 });
  assert.equal((await entry()).status, "failed");
  assert.equal(await setWhatsAppByPhone(db, "919000000000", false), 0);
});

test("a temporary failure is retried, a refusal is not", async () => {
  await user("u1");
  await optInOnVerify(db, "u1");
  await enqueueWhatsApp(db, { key: "k/1", uid: "u1", job });
  await drainWhatsAppOutbox(db, async () => Promise.reject(new Error("network")), { gapMs: 0 });
  assert.deepEqual([(await entry()).status, (await entry()).attempts], ["queued", 1]);
  await db.collection(WHATSAPP_OUTBOX).doc((await db.collection(WHATSAPP_OUTBOX).get()).docs[0]!.id).update({ nextAttemptAt: Timestamp.now() });
  await drainWhatsAppOutbox(db, async () => ({ ok: false, retry: false, error: "not on WhatsApp" }), { gapMs: 0 });
  assert.deepEqual([(await entry()).status, (await entry()).job], ["failed", null]);
});

test("a phone follows the last person to sign in on it", async () => {
  const token = "t".repeat(40);
  const device = { token, platform: "android" as const, deviceLabel: null };
  await registerFcmToken(db, "u1", device);
  await registerFcmToken(db, "u2", device);
  assert.deepEqual([await listFcmTokens(db, "u1"), await listFcmTokens(db, "u2")], [[], [token]]);
});

test("setup reminders: the right people, on the right days, with the next step", async () => {
  await user("new", { role: "artist", createdAt: ago(1) });
  await user("two", { role: "artist", createdAt: ago(2.5) });
  await user("seven", { role: "aggregator", createdAt: ago(7.5) });
  await user("buyer", { createdAt: ago(2.5) });
  await user("gone", { role: "artist", status: "deleted", createdAt: ago(2.5) });
  const due = (await dueSetupReminders(db)).sort((a, b) => a.uid.localeCompare(b.uid));
  assert.deepEqual(due.map((d) => [d.uid, d.stage, d.path]), [["seven", "7d", "/aggregator/profile"], ["two", "2d", "/dashboard/profile"]]);

  assert.deepEqual([1, 2, 3.9, 4.1, 7, 9.1].map((d) => setupStageFor(d * DAY)), [null, "2d", "2d", null, "7d", null]);
  const done = { role: "artist", mouSigned: true, profile: { aadhaarStatus: "approved" as const, bankAccountMasked: "•••• 1234" }, hasWork: true };
  assert.equal(nextSetupStep(done), null);
  assert.match(nextSetupStep({ ...done, hasWork: false })!.step, /first artwork/);
  assert.match(nextSetupStep({ ...done, profile: { aadhaarStatus: "rejected" } })!.step, /identity/);
});

test("remittance reminders: unpaid cash sales only", async () => {
  await db.doc("aggregatorHoldings/h1").set({ aggregatorId: "g1", artworkId: "a1" });
  await db.doc("artworks/a1").set({ title: "Monsoon" });
  const sale = (id: string, extra: object) => db.doc(`aggregatorSales/${id}`).set({ holdingId: "h1", artworkId: "a1", paymentRoute: "cash_at_premises", soldPricePaise: 100, remittedAt: null, ...extra });
  await sale("soon", { remitDueAt: ago(-1) });
  await sale("late", { remitDueAt: ago(1) });
  await sale("paid", { remitDueAt: ago(1), remittedAt: ago(1) });
  await sale("online", { remitDueAt: ago(1), paymentRoute: "online" });
  await sale("later", { remitDueAt: ago(-5) });
  assert.deepEqual((await dueRemittanceReminders(db)).map((r) => [r.saleId, r.overdue]).sort(), [["late", true], ["soon", false]]);
});

test("weekly digest: only what is new, only to people who asked, once a week", async () => {
  const live = (id: string) => db.doc(`artworks/${id}`).set({ title: id, listing: { onMarketplace: true, artistName: "Meera" } });
  await user("yes");
  await user("no");
  await updateNotificationPreferences(db, "yes", { weeklyDigest: true });
  await live("old");
  const monday = Date.parse("2026-12-28T10:30:00+05:30");
  const first = (await dueWeeklyDigest(db, monday))!;
  assert.equal(first.total, 0, "the first run only takes stock");
  await first.done();
  await live("fresh");
  assert.equal(await dueWeeklyDigest(db, monday + 6 * DAY), null);
  const next = (await dueWeeklyDigest(db, monday + 7 * DAY))!;
  assert.deepEqual([next.total, next.pieces, next.uids], [1, [{ title: "fresh", artist: "Meera" }], ["yes"]]);

  assert.notEqual(digestWeek(Date.parse("2026-12-28T09:59:00+05:30")), digestWeek(monday), "turns over on Monday at 10");
  assert.equal(isDaytimeInIndia(Date.parse("2026-12-28T09:59:00+05:30")), false);
  assert.equal(isDaytimeInIndia(Date.parse("2026-12-28T19:59:00+05:30")), true);
});
