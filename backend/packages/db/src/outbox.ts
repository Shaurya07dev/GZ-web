// Mail waiting to be sent: outbox/{idempotency key} (BH-19). A queued email
// survives a restart and goes out at a pace the provider accepts. A sent one is
// deleted; one that keeps failing stays, with nextAttemptAt null, to be looked
// at (set nextAttemptAt to a time to try it again).

import { Timestamp, type Firestore } from "firebase-admin/firestore";

const COLLECTION = "outbox";
/** Wait before each retry; after the last one the mail is given up on. */
const RETRY_AFTER_MS = [1, 5, 30, 120, 720].map((minutes) => minutes * 60_000);

export interface OutboxMail {
  to: string[];
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  replyTo?: string | undefined;
  tag?: string | undefined;
}

export interface OutboxDoc {
  mail: OutboxMail;
  attempts: number;
  nextAttemptAt: Timestamp | null;
  createdAt: Timestamp;
}

/** The same key is one entry: queuing it again replaces it. */
export async function enqueueMail(db: Firestore, mail: OutboxMail): Promise<void> {
  const now = Timestamp.now();
  // The round trip drops undefined fields, which Firestore refuses.
  const doc: OutboxDoc = { mail: JSON.parse(JSON.stringify(mail)) as OutboxMail, attempts: 0, nextAttemptAt: now, createdAt: now };
  await db.collection(COLLECTION).doc(encodeURIComponent(mail.idempotencyKey)).set(doc);
}

/**
 * Sends the mail that is due, oldest first, `gapMs` apart. `send` answers false
 * for one to try again later. Returns how many were tried. Run under a lease,
 * so two processes don't pick up the same entries.
 */
export async function drainOutbox(db: Firestore, send: (mail: OutboxMail) => Promise<boolean>, { limit = 20, gapMs = 600 } = {}): Promise<number> {
  const due = await db.collection(COLLECTION).where("nextAttemptAt", "<=", Timestamp.now()).orderBy("nextAttemptAt").limit(limit).get();
  for (const [index, snap] of due.docs.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, gapMs));
    const { mail, attempts } = snap.data() as OutboxDoc;
    if (await send(mail).catch(() => false)) {
      await snap.ref.delete();
      continue;
    }
    const wait = RETRY_AFTER_MS[attempts];
    await snap.ref.update({ attempts: attempts + 1, nextAttemptAt: wait === undefined ? null : Timestamp.fromMillis(Date.now() + wait) });
  }
  return due.size;
}
