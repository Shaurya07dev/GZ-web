// Account deletion requests. Distinct from artist deactivation
// (deactivation.ts): deletion applies to ANY role (customer, artist,
// aggregator), is irreversible on approval, and scrubs the user's PII
// from UserDoc. Transactions (orders, payments, invoices, EWBs) are
// preserved untouched per DPDP Act 2023 / IT Act Section 194-O, which
// mandate an 8-year retention for commerce records.
//
// Request state lives in auditLogs so there's no new collection to
// migrate and no admin-side state-sync concern — the latest matching
// row IS the status, same as deactivation.ts.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { Collections, type AuditLogDoc, type UserDoc } from "./collections.ts";
import { DbError } from "./errors.ts";

export class AccountDeletionError extends DbError {}

export const accountDeletionStatuses = ["none", "pending", "approved", "rejected"] as const;
export type AccountDeletionStatus = (typeof accountDeletionStatuses)[number];

export interface AccountDeletionRequest {
  userId: string;
  userName: string;
  userEmail: string;
  userRole: UserDoc["role"];
  reason: string;
  requestedAt: string;
  status: Exclude<AccountDeletionStatus, "none">;
  decidedAt: string | null;
  decisionNote: string | null;
}

async function latestDeletionStatus(db: Firestore, userId: string): Promise<AccountDeletionStatus> {
  const snap = await db
    .collection(Collections.auditLog)
    .where("entityId", "==", userId)
    .orderBy("createdAt")
    .get();
  const rows = snap.docs
    .map((d) => d.data() as AuditLogDoc)
    .filter((r) => r.action.startsWith("account_deletion."));
  const latest = rows[rows.length - 1];
  if (!latest) return "none";
  if (latest.action === "account_deletion.requested") return "pending";
  if (latest.action === "account_deletion.approved") return "approved";
  if (latest.action === "account_deletion.rejected") return "rejected";
  return "none";
}

export async function getAccountDeletionStatus(db: Firestore, userId: string): Promise<AccountDeletionStatus> {
  return latestDeletionStatus(db, userId);
}

export async function requestAccountDeletion(db: Firestore, userId: string, reason: string): Promise<void> {
  const current = await latestDeletionStatus(db, userId);
  if (current === "pending") throw new AccountDeletionError("A deletion request is already pending");
  if (current === "approved") throw new AccountDeletionError("Account has already been deleted");
  await db.collection(Collections.auditLog).add({
    adminId: userId,
    action: "account_deletion.requested",
    entityType: "user",
    entityId: userId,
    entityLabel: null,
    detail: { reason },
    createdAt: FieldValue.serverTimestamp(),
  });
}

export async function cancelAccountDeletion(db: Firestore, userId: string): Promise<void> {
  // User changed their mind — allowed only while still pending.
  const current = await latestDeletionStatus(db, userId);
  if (current !== "pending") throw new AccountDeletionError("No pending deletion request to cancel");
  await db.collection(Collections.auditLog).add({
    adminId: userId,
    action: "account_deletion.rejected",
    entityType: "user",
    entityId: userId,
    entityLabel: null,
    detail: { note: "Cancelled by user" },
    createdAt: FieldValue.serverTimestamp(),
  });
}

// What a scrubbed user looks like. We blank the human identifiers but
// keep the row because every order, payment and invoice has a FK to
// userId that we're legally obliged to retain. role/status are kept
// so admin queries that filter by them still work.
function scrubPatch(): Record<string, unknown> {
  return {
    name: "[deleted]",
    email: `deleted-${Date.now()}@galleryzone.invalid`,
    phone: null,
    phoneVerifiedAt: null,
    status: "deleted" as const,
  };
}

export async function approveAccountDeletion(
  db: Firestore,
  userId: string,
  adminId: string,
  note: string | null,
): Promise<{ scrubbedEmail: string }> {
  const current = await latestDeletionStatus(db, userId);
  if (current !== "pending") throw new AccountDeletionError("No pending deletion request to approve");

  const userRef = db.collection(Collections.users).doc(userId);
  const scrub = scrubPatch();
  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) throw new AccountDeletionError(`No user ${userId}`);
    tx.update(userRef, scrub);
    tx.set(db.collection(Collections.auditLog).doc(), {
      adminId,
      action: "account_deletion.approved",
      entityType: "user",
      entityId: userId,
      entityLabel: null,
      detail: note ? { note } : null,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { scrubbedEmail: scrub.email as string };
}

export async function rejectAccountDeletion(
  db: Firestore,
  userId: string,
  adminId: string,
  note: string | null,
): Promise<void> {
  const current = await latestDeletionStatus(db, userId);
  if (current !== "pending") throw new AccountDeletionError("No pending deletion request to reject");
  await db.collection(Collections.auditLog).add({
    adminId,
    action: "account_deletion.rejected",
    entityType: "user",
    entityId: userId,
    entityLabel: null,
    detail: note ? { note } : null,
    createdAt: FieldValue.serverTimestamp(),
  });
}

const iso = (t: FirebaseFirestore.Timestamp | null | undefined): string | null =>
  t && typeof t.toDate === "function" ? t.toDate().toISOString() : null;

// Every pending + recently-decided deletion request, newest first, with
// the user's current profile joined (post-approval that profile is
// already scrubbed, which admin needs to see so the row can't be
// re-approved by accident).
export async function listAccountDeletionRequests(db: Firestore, limit = 300): Promise<AccountDeletionRequest[]> {
  const snap = await db
    .collection(Collections.auditLog)
    .where("action", "in", ["account_deletion.requested", "account_deletion.approved", "account_deletion.rejected"])
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  // Fold audit rows into one record per user (latest cycle only).
  type Bucket = {
    requestedAt: FirebaseFirestore.Timestamp | null;
    reason: string;
    decidedAt: FirebaseFirestore.Timestamp | null;
    decisionNote: string | null;
    status: AccountDeletionRequest["status"];
  };
  const byUser = new Map<string, Bucket>();
  // Reverse so the earliest row of the cycle lands first.
  for (const d of [...snap.docs].reverse()) {
    const row = d.data() as AuditLogDoc;
    const userId = row.entityId;
    if (!userId) continue;
    const bucket: Bucket = byUser.get(userId) ?? {
      requestedAt: null,
      reason: "",
      decidedAt: null,
      decisionNote: null,
      status: "pending",
    };
    if (row.action === "account_deletion.requested") {
      bucket.requestedAt = row.createdAt;
      bucket.reason = (row.detail as { reason?: string } | null)?.reason ?? "";
      bucket.status = "pending";
      bucket.decidedAt = null;
      bucket.decisionNote = null;
    } else if (row.action === "account_deletion.approved") {
      bucket.decidedAt = row.createdAt;
      bucket.decisionNote = (row.detail as { note?: string } | null)?.note ?? null;
      bucket.status = "approved";
    } else if (row.action === "account_deletion.rejected") {
      bucket.decidedAt = row.createdAt;
      bucket.decisionNote = (row.detail as { note?: string } | null)?.note ?? null;
      bucket.status = "rejected";
    }
    byUser.set(userId, bucket);
  }

  const userIds = Array.from(byUser.keys());
  const users = new Map<string, UserDoc>();
  await Promise.all(
    userIds.map(async (uid) => {
      const s = await db.collection(Collections.users).doc(uid).get();
      if (s.exists) users.set(uid, s.data() as UserDoc);
    }),
  );

  return userIds
    .map((uid) => {
      const bucket = byUser.get(uid)!;
      const user = users.get(uid);
      if (!user || !bucket.requestedAt) return null;
      return {
        userId: uid,
        userName: user.name,
        userEmail: user.email,
        userRole: user.role,
        reason: bucket.reason,
        requestedAt: iso(bucket.requestedAt) ?? new Date(0).toISOString(),
        status: bucket.status,
        decidedAt: iso(bucket.decidedAt),
        decisionNote: bucket.decisionNote,
      } satisfies AccountDeletionRequest;
    })
    .filter((r): r is AccountDeletionRequest => r !== null)
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}
