// Short-lived named leases so a background job runs on one API process at a
// time. Sweeps are started with setInterval in every process, so with two
// replicas (or old + new during a deploy) each would run twice. A tick runs
// inside withLease and is skipped while another process holds the lease.
//
// One doc per lease at `systemLeases/{name}`: { holderId, acquiredAt,
// expiresAt }. Acquire and release are Firestore transactions, so two
// processes racing for a free lease see at most one winner. A holder that
// dies never releases; once expiresAt passes anyone may take over.

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

const COLLECTION = "systemLeases";

export interface SystemLeaseDoc {
  holderId: string;
  acquiredAt: Timestamp;
  expiresAt: Timestamp;
}

/**
 * Take (or renew) lease `name` for `ttlMs`. Returns true when this holder
 * now owns it, false when another holder has an unexpired lease.
 */
export async function tryAcquireLease(db: Firestore, name: string, ttlMs: number, holderId: string): Promise<boolean> {
  if (!(ttlMs > 0)) throw new Error("tryAcquireLease: ttlMs must be positive");
  const ref = db.collection(COLLECTION).doc(name);
  return db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() as Partial<SystemLeaseDoc> | undefined;
    const nowMs = Date.now();
    // A doc with no readable expiry counts as expired, not as a lock nobody can ever take.
    if (current && current.holderId !== holderId && (current.expiresAt?.toMillis() ?? 0) > nowMs) return false;
    const lease: SystemLeaseDoc = {
      holderId,
      acquiredAt: Timestamp.fromMillis(nowMs),
      expiresAt: Timestamp.fromMillis(nowMs + ttlMs),
    };
    tx.set(ref, lease);
    return true;
  });
}

/** Give up lease `name`, but only if `holderId` still holds it. */
export async function releaseLease(db: Firestore, name: string, holderId: string): Promise<void> {
  const ref = db.collection(COLLECTION).doc(name);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() as Partial<SystemLeaseDoc> | undefined;
    if (current?.holderId === holderId) tx.delete(ref);
  });
}

/**
 * Run `job` under lease `name` and release it afterwards. Returns false,
 * without running the job, when the lease is taken. `ttlMs` only matters if
 * this process dies mid-job.
 */
export async function withLease(db: Firestore, name: string, ttlMs: number, job: () => Promise<void>): Promise<boolean> {
  // A fresh holder per call, so two calls never share a lease, even in one process.
  const holderId = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  if (!(await tryAcquireLease(db, name, ttlMs, holderId))) return false;
  try {
    await job();
  } finally {
    // A failed release is left to expiry, and must not hide the job's own error.
    await releaseLease(db, name, holderId).catch(() => {});
  }
  return true;
}
