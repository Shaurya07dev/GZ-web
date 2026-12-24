// WhatsApp messages waiting to be sent: whatsappOutbox/{event key}__{uid}.
//
// Unlike the email provider, WhatsApp has no "I've already sent this one" key of
// its own, so the entry stays after sending and is the record that stops a repeat
// webhook from messaging someone twice. The phone number and the words are
// removed once the message is sent or given up on.

import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { Collections, userProfileCol, type NotificationPreferences, type UserDoc } from "./collections.ts";
import { notificationIdFor } from "./notifications.ts";

export const WHATSAPP_OUTBOX = "whatsappOutbox";
const RETRY_AFTER_MS = [1, 5, 30, 120].map((minutes) => minutes * 60_000);
/** "Out for delivery today" is worse than nothing a day late. */
const STALE_AFTER_MS = 24 * 60 * 60_000;
const ALREADY_EXISTS = 6;

/** What to send. `body` is the ready-made request for Meta. */
export interface WhatsAppJob {
  phone: string;
  body: Record<string, unknown>;
}

export interface WhatsAppOutboxDoc {
  uid: string;
  key: string;
  status: "queued" | "sent" | "failed";
  job: WhatsAppJob | null;
  attempts: number;
  nextAttemptAt: Timestamp | null;
  createdAt: Timestamp;
  sentAt: Timestamp | null;
  messageId: string | null;
  error: string | null;
}

export type WhatsAppSendResult = { ok: true; messageId: string } | { ok: false; retry: boolean; error: string };

/** Queues a message once per (event, account). False when that one was queued before. */
export async function enqueueWhatsApp(db: Firestore, input: { key: string; uid: string; job: WhatsAppJob }): Promise<boolean> {
  const now = Timestamp.now();
  const doc: WhatsAppOutboxDoc = { uid: input.uid, key: input.key, status: "queued", job: input.job, attempts: 0, nextAttemptAt: now, createdAt: now, sentAt: null, messageId: null, error: null };
  try {
    await db.collection(WHATSAPP_OUTBOX).doc(`${notificationIdFor(input.key)}__${input.uid}`).create(doc);
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === ALREADY_EXISTS) return false;
    throw error;
  }
}

/** Sends what is due, oldest first. Run under a lease. Returns how many were handled. */
export async function drainWhatsAppOutbox(db: Firestore, send: (job: WhatsAppJob) => Promise<WhatsAppSendResult>, { limit = 20, gapMs = 100 } = {}): Promise<number> {
  const due = await db.collection(WHATSAPP_OUTBOX).where("nextAttemptAt", "<=", Timestamp.now()).orderBy("nextAttemptAt").limit(limit).get();
  for (const [index, snap] of due.docs.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
    const { job, attempts, createdAt, uid } = snap.data() as WhatsAppOutboxDoc;
    const giveUp = (error: string) => snap.ref.update({ status: "failed", error: error.slice(0, 300), job: null, nextAttemptAt: null, attempts: attempts + 1 });
    if (!job || Date.now() - createdAt.toMillis() > STALE_AFTER_MS) {
      await giveUp("too old to be useful");
      continue;
    }
    // Asked again here, because someone may have replied STOP since it was queued.
    if (!(await whatsAppAllowed(db, uid, job.phone))) {
      await giveUp("switched off or number changed");
      continue;
    }
    const result = await send(job).catch((error: unknown): WhatsAppSendResult => ({ ok: false, retry: true, error: String(error) }));
    const wait = RETRY_AFTER_MS[attempts];
    if (result.ok) {
      await snap.ref.update({ status: "sent", sentAt: Timestamp.now(), messageId: result.messageId, job: null, nextAttemptAt: null, attempts: attempts + 1, error: null });
    } else if (!result.retry || wait === undefined) {
      await giveUp(result.error);
    } else {
      await snap.ref.update({ attempts: attempts + 1, error: result.error.slice(0, 300), nextAttemptAt: Timestamp.fromMillis(Date.now() + wait) });
    }
  }
  return due.size;
}

async function whatsAppAllowed(db: Firestore, uid: string, phone: string): Promise<boolean> {
  const [user, profile] = await Promise.all([db.collection(Collections.users).doc(uid).get(), db.collection(userProfileCol(uid)).doc("data").get()]);
  const u = user.data() as UserDoc | undefined;
  // A closed account's number has been wiped by now; the goodbye was written before that.
  if (u?.status === "deleted") return true;
  const prefs = (profile.data() as { notificationPreferences?: NotificationPreferences } | undefined)?.notificationPreferences;
  return Boolean(u?.phoneVerifiedAt) && u?.phone === phone && prefs?.whatsappEnabled === true;
}

/** Meta said later that a message it had accepted never arrived. */
export async function recordWhatsAppFailure(db: Firestore, messageId: string, error: string): Promise<void> {
  const snap = await db.collection(WHATSAPP_OUTBOX).where("messageId", "==", messageId).limit(1).get();
  await snap.docs[0]?.ref.update({ status: "failed", error: error.slice(0, 300) });
}

/** STOP (or START) from a phone: switches WhatsApp updates for the accounts that confirmed that number. Returns how many. */
export async function setWhatsAppByPhone(db: Firestore, phone: string, enabled: boolean): Promise<number> {
  const local = phone.replace(/\D/g, "").slice(-10);
  if (local.length !== 10) return 0;
  const snap = await db.collection(Collections.users).where("phone", "==", local).get();
  const verified = snap.docs.filter((d) => (d.data() as UserDoc).phoneVerifiedAt);
  await Promise.all(verified.map((d) => db.collection(userProfileCol(d.id)).doc("data").set({ notificationPreferences: { whatsappEnabled: enabled } }, { merge: true })));
  return verified.length;
}

/** Confirming a number is where people are told about WhatsApp updates, so it switches them on, unless they had switched them off. */
export async function optInOnVerify(db: Firestore, uid: string): Promise<void> {
  const ref = db.collection(userProfileCol(uid)).doc("data");
  const prefs = ((await ref.get()).data() as { notificationPreferences?: NotificationPreferences } | undefined)?.notificationPreferences;
  if (prefs?.whatsappEnabled !== undefined) return;
  await ref.set({ notificationPreferences: { whatsappEnabled: true }, whatsappOptInAt: FieldValue.serverTimestamp() }, { merge: true });
}
