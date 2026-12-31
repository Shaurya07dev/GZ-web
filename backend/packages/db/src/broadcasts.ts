// Admin broadcasts: one message typed once, delivered to every artist, every aggregator, or both.
//
// Each recipient gets two things: a thread in their Messages inbox (the page that used to be empty:
// messageThreads, read by GET /v1/messages) and a bell notification that points at it. The broadcast itself
// is kept in `broadcasts` so the admin can see what was sent, to whom, and by whom.
//
// Sending only records the broadcast; deliverBroadcasts() writes the recipients' copies afterwards, 200
// accounts at a time, saving its place with each page so a restart carries on where it stopped.

import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { Collections, type BroadcastDoc, type MessageThreadDoc, type UserDoc } from "./collections.ts";
import { DbError } from "./errors.ts";
import { notificationIdFor, userNotificationsCol, type NotificationDoc } from "./notifications.ts";
import { adminNames } from "./reviews.ts";

export class BroadcastError extends DbError {}

export const broadcastAudiences = ["artist", "aggregator"] as const;
export type BroadcastAudience = (typeof broadcastAudiences)[number];

export const BROADCAST_TITLE_MAX = 80;
export const BROADCAST_BODY_MAX = 2000;

/** Which accounts a broadcast reaches: the chosen roles, minus suspended and blocked accounts. Pure. */
export function recipientsOf(users: { id: string; role: string; status: string }[], audiences: readonly string[]): string[] {
  return users.filter((u) => audiences.includes(u.role) && u.status !== "suspended" && u.status !== "blocked").map((u) => u.id);
}

/** The one-line preview the inbox shows before a message is opened. Pure. */
export function previewOf(body: string, max = 120): string {
  const oneLine = body.replace(/\s+/g, " ").trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1).trimEnd()}…`;
}

async function accountsIn(db: Firestore, audiences: readonly BroadcastAudience[]) {
  const snap = await db.collection(Collections.users).where("role", "in", [...audiences]).get();
  return snap.docs.map((d) => {
    const user = d.data() as UserDoc;
    return { id: d.id, role: user.role as string, status: user.status as string };
  });
}

/** How many people each audience would reach right now, for the "Reaches N" line while composing. */
export async function broadcastReach(db: Firestore): Promise<Record<BroadcastAudience, number>> {
  const accounts = await accountsIn(db, broadcastAudiences);
  return {
    artist: recipientsOf(accounts, ["artist"]).length,
    aggregator: recipientsOf(accounts, ["aggregator"]).length,
  };
}

export interface BroadcastInput {
  adminId: string;
  audiences: BroadcastAudience[];
  title: string;
  body: string;
  /** A path on the site the message points at ("/dashboard/coa-nfc"), or null. */
  url: string | null;
}

const PAGE = 200;

/** Records a broadcast for delivery. recipientCount is who it reaches now; the delivered total replaces it. */
export async function queueBroadcast(db: Firestore, input: BroadcastInput): Promise<{ id: string; recipientCount: number }> {
  const title = input.title.trim();
  const body = input.body.trim();
  const audiences = [...new Set(input.audiences)];
  if (!title || title.length > BROADCAST_TITLE_MAX) throw new BroadcastError(`The title must be 1 to ${BROADCAST_TITLE_MAX} characters`);
  if (!body || body.length > BROADCAST_BODY_MAX) throw new BroadcastError(`The message must be 1 to ${BROADCAST_BODY_MAX} characters`);
  if (audiences.length === 0) throw new BroadcastError("Choose who should get the message");

  const accounts = await accountsIn(db, audiences);
  const uids = recipientsOf(accounts, audiences);
  if (uids.length === 0) throw new BroadcastError("Nobody is in that audience yet");

  const ref = db.collection(Collections.broadcasts).doc();
  const doc: BroadcastDoc = {
    title,
    body,
    audiences,
    url: input.url,
    sentBy: input.adminId,
    sentAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    recipientCount: uids.length,
    status: "sending",
    cursor: null,
    deliveredCount: 0,
  };
  await ref.create(doc);

  await db.collection(Collections.auditLog).add({
    adminId: input.adminId,
    action: "broadcast.sent",
    entityType: "broadcast",
    entityId: ref.id,
    entityLabel: title,
    detail: { audiences, recipientCount: uids.length },
    createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id, recipientCount: uids.length };
}

/** Called with each page of people who have just been given a broadcast, to push it to their phones. */
export type OnBroadcast = (uid: string, message: { notificationId: string; title: string; body: string; url: string }) => Promise<unknown>;

/** Delivers the next page of one broadcast. False once there is nothing left to do. */
export async function deliverBroadcastPage(db: Firestore, broadcastId: string, onDelivered?: OnBroadcast): Promise<boolean> {
  const ref = db.collection(Collections.broadcasts).doc(broadcastId);
  const job = (await ref.get()).data() as BroadcastDoc | undefined;
  if (job?.status !== "sending") return false;

  let query = db.collection(Collections.users).where("role", "in", job.audiences).orderBy(FieldPath.documentId()).limit(PAGE);
  if (job.cursor) query = query.startAfter(job.cursor);
  const snap = await query.get();
  const accounts = snap.docs.map((d) => {
    const user = d.data() as UserDoc;
    return { id: d.id, role: user.role as string, status: user.status as string };
  });
  const uids = new Set(recipientsOf(accounts, job.audiences));
  const last = snap.docs.at(-1)?.id ?? job.cursor ?? null;
  const done = snap.size < PAGE;
  const notificationKey = notificationIdFor(`broadcast/${broadcastId}`);
  const preview = previewOf(job.body);

  // The copies and the cursor commit together, and only if nobody else has moved the cursor meanwhile,
  // so each account gets the message once even if two processes deliver at the same time.
  const urlFor = (role: string) => job.url ?? (role === "aggregator" ? "/aggregator/messages" : "/dashboard/messages");
  const mine = await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() as BroadcastDoc | undefined;
    if (current?.status !== "sending" || (current.cursor ?? null) !== (job.cursor ?? null)) return false;
    for (const { id: uid, role } of accounts) {
      if (!uids.has(uid)) continue;
      const thread: Omit<MessageThreadDoc, "receivedAt"> & { receivedAt: FieldValue } = {
        userId: uid,
        fromLabel: "GalleryZone",
        subject: job.title,
        preview,
        body: job.body,
        unread: true,
        receivedAt: FieldValue.serverTimestamp(),
      };
      tx.set(db.collection(Collections.messageThreads).doc(`bc_${broadcastId}_${uid}`), thread, { merge: true });
      const bell: Omit<NotificationDoc, "createdAt"> & { createdAt: FieldValue } = {
        title: job.title,
        body: preview,
        url: urlFor(role),
        readAt: null,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(db.collection(userNotificationsCol(uid)).doc(notificationKey), bell, { merge: true });
    }
    const delivered = (current.deliveredCount ?? 0) + uids.size;
    tx.update(ref, { cursor: last, deliveredCount: delivered, ...(done ? { status: "sent", recipientCount: delivered } : {}) });
    return true;
  });
  if (mine && onDelivered) {
    const people = accounts.filter((a) => uids.has(a.id));
    // Twenty at a time: a slow push service must not hold up the next page for long.
    for (let i = 0; i < people.length; i += 20) {
      await Promise.allSettled(people.slice(i, i + 20).map((a) => onDelivered(a.id, { notificationId: notificationKey, title: job.title, body: preview, url: urlFor(a.role) })));
    }
  }
  return !done;
}

/** Delivers every broadcast still being sent, including one a restart interrupted. */
export async function deliverBroadcasts(db: Firestore, onDelivered?: OnBroadcast): Promise<void> {
  const pending = await db.collection(Collections.broadcasts).where("status", "==", "sending").get();
  for (const doc of pending.docs) {
    while (await deliverBroadcastPage(db, doc.id, onDelivered));
  }
}

export interface BroadcastView {
  id: string;
  title: string;
  body: string;
  audiences: string[];
  url: string | null;
  sentByName: string;
  sentAt: string;
  recipientCount: number;
}

/** What has been sent, newest first. */
export async function listBroadcasts(db: Firestore, limit = 50): Promise<BroadcastView[]> {
  const snap = await db.collection(Collections.broadcasts).orderBy("sentAt", "desc").limit(Math.min(Math.max(limit, 1), 200)).get();
  const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as BroadcastDoc) }));
  const names = await adminNames(db, rows.map((r) => r.sentBy));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    audiences: r.audiences,
    url: r.url,
    sentByName: names.get(r.sentBy) ?? "An admin",
    sentAt: r.sentAt?.toDate().toISOString() ?? new Date(0).toISOString(),
    recipientCount: r.recipientCount,
  }));
}
