// Run: npm run test:emulator
//
// The real Emails service with fake senders: who hears about an event on which
// channel, and what must never leave email.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import "../testing/nest-loader.ts";

process.env.GCLOUD_PROJECT = "demo-gz-test-channels";
process.env.PUBLIC_SITE_URL = "https://www.galleryzone.in";
const { Emails } = await import("./emails.ts");
const { getTestDb, resetDb } = await import("@galleryzone/db/src/testing/emulator.ts");
const { updateNotificationPreferences } = await import("@galleryzone/db");

const db = getTestDb();
const sent = { mail: [] as string[], push: [] as Array<{ uids: string[]; url: string | null; notificationId: string }>, whatsapp: [] as Array<{ uid: string; text: string }> };
const whatsapp = { enabled: true, queue: async (_key: string, uid: string, job: { body: unknown }) => void sent.whatsapp.push({ uid, text: JSON.stringify(job.body) }) };
const emails = new Emails(
  db,
  { corsOrigins: [] } as never,
  { enabled: false, send: async (m: { subject: string }) => void sent.mail.push(m.subject) } as never,
  { sendToUsers: async (_db: unknown, uids: string[], p: { url: string | null; notificationId: string }) => (uids.length ? sent.push.push({ uids, ...p }) : 0) } as never,
  null as never,
  whatsapp as never,
);
const person = async (uid: string, extra: Record<string, unknown> = {}) => {
  await db.doc(`users/${uid}`).set({ email: `${uid}@example.test`, name: "Priya Sharma", role: "customer", status: "active", phone: "9876543210", phoneVerifiedAt: Timestamp.now(), createdAt: Timestamp.now(), ...extra });
  await updateNotificationPreferences(db, uid, { whatsappEnabled: true });
};
const inbox = async (uid: string) => (await db.collection(`users/${uid}/notifications`).get()).docs.map((d) => d.data());

beforeEach(async () => {
  await resetDb();
  whatsapp.enabled = true;
  for (const list of Object.values(sent)) list.length = 0;
});
after(() => db.terminate());

test("one event reaches all four channels, and the push names its inbox copy", async () => {
  await person("u1");
  await emails.paymentFailed({ orderId: "o1", customerId: "u1", title: "Monsoon", totalPaise: 100_000 });
  assert.equal(sent.mail.length, 1);
  assert.equal((await inbox("u1")).length, 1);
  assert.equal((await db.doc(`users/u1/notifications/${sent.push[0]!.notificationId}`).get()).exists, true);
  assert.deepEqual(sent.whatsapp.map((w) => w.uid), ["u1"]);
  assert.match(sent.whatsapp[0]!.text, /gz_payment_failed_v1.*Monsoon/);
});

test("WhatsApp needs a confirmed number, a yes, and the switch", async () => {
  await person("unconfirmed", { phoneVerifiedAt: null });
  await person("no");
  await updateNotificationPreferences(db, "no", { whatsappEnabled: false });
  await emails.accountStatusChanged({ userId: "unconfirmed", status: "suspended" });
  await emails.accountStatusChanged({ userId: "no", status: "suspended" });
  whatsapp.enabled = false;
  await person("u1");
  await emails.accountStatusChanged({ userId: "u1", status: "suspended" });
  assert.deepEqual([sent.whatsapp.length, sent.mail.length, sent.push.length], [0, 3, 3]);
});

test("a cart reminder on WhatsApp also needs a yes to news", async () => {
  await person("u1");
  const cart = { uid: "u1", firstArtworkTitle: "Monsoon", extraCount: 0 };
  await emails.abandonedCart({ ...cart, cartEntryKey: "c1" });
  assert.equal(sent.whatsapp.length, 0);
  await updateNotificationPreferences(db, "u1", { marketing: true });
  await emails.abandonedCart({ ...cart, cartEntryKey: "c2" });
  assert.equal(sent.whatsapp.length, 1);
});

test("the email confirmation link and one-time codes stay in email", async () => {
  await person("u1");
  await emails.welcome("u1", "https://www.galleryzone.in/verify-email?token=SECRET");
  await emails.signupEmailOtp("u1@example.test", "Priya", "482913");
  await emails.passwordResetOtp("u1@example.test", "Priya", "482913");
  assert.equal(sent.mail.length, 3);
  assert.equal((await inbox("u1")).length, 1, "only the welcome is in the inbox");
  assert.doesNotMatch(JSON.stringify([await inbox("u1"), sent.push, sent.whatsapp]), /SECRET|482913/);
});

test("a repeated webhook doesn't buzz the phone again; a repeated reminder sends nothing at all", async () => {
  await person("u1");
  const failed = { orderId: "o1", customerId: "u1", title: "Monsoon", totalPaise: 100_000 };
  await emails.paymentFailed(failed);
  await emails.paymentFailed(failed);
  assert.equal(sent.push.length, 1);

  await person("a1", { role: "artist", phone: null });
  const mails = sent.mail.length;
  const reminder = { uid: "a1", stage: "2d" as const, step: "sign the artist agreement", path: "/dashboard/profile" };
  await emails.setupReminder(reminder);
  await emails.setupReminder(reminder);
  assert.equal(sent.mail.length, mails + 1);
});

test("a submitted check reaches the person and every admin", async () => {
  await person("a1", { role: "artist" });
  await person("admin", { role: "admin" });
  await emails.checkSubmitted("a1", "kyc");
  assert.deepEqual([(await inbox("a1")).length, (await inbox("admin"))[0]?.url], [1, "/admin/moderation/kyc"]);
});
