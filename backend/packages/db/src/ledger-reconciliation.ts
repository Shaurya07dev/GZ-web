// Ledger reconciliation (audit 1.8).
//
// Every SettlementDoc stamps `platformRevenuePaise` — the amount
// GalleryZone keeps from the sale. The same number also lands in the
// ledger as a `platform_revenue` posting (settlement.ts). If those two
// numbers ever drift, something is wrong: either a settlement wrote a
// stamp without the ledger entry (lost money for reporting), or a
// ledger entry exists for which no settlement row explains it (money
// on the books nobody can trace).
//
// This module gives admin + a scheduled cron a single call to compare
// the two and surface any delta. Expected delta is ZERO — a non-zero
// result is a bug, not a rounding artefact (every helper deals in
// paise-ints, no floats).

import type { Firestore } from "firebase-admin/firestore";
import { Collections, type SettlementDoc, type LedgerEntryDoc, type LedgerAccountDoc } from "./collections.ts";

export interface PlatformRevenueReconciliation {
  /** Sum of SettlementDoc.platformRevenuePaise across the window. */
  stampedTotalPaise: number;
  /** Sum of platform_revenue ledger entries across the window.
   *  NEGATIVE in the ledger convention (credits are revenue leaving the
   *  escrow and accruing to platform_revenue) — we return the absolute
   *  so a positive-means-more-revenue comparison is natural. */
  ledgerTotalPaise: number;
  /** stampedTotalPaise - ledgerTotalPaise. Zero = healthy. A nonzero
   *  value names the failure mode: positive = settlements show more
   *  revenue than the ledger posted (missing ledger entry); negative =
   *  ledger has more revenue than settlements claim (missing stamp or
   *  orphan posting). */
  deltaPaise: number;
  /** Number of SettlementDoc rows summed. */
  settlementRows: number;
  /** Number of platform_revenue ledger entries summed. */
  ledgerRows: number;
  /** Earliest createdAt across the two sources, or null if both empty. */
  windowStart: Date | null;
  windowEnd: Date | null;
}

/** Run the reconciliation over all history (or within [since, until] if
 *  supplied). Admin-triggered from /v1/admin/reconciliation; a daily
 *  cron can wrap it and alert on nonzero delta. */
export async function reconcilePlatformRevenue(
  db: Firestore,
  bounds?: { since?: Date; until?: Date },
): Promise<PlatformRevenueReconciliation> {
  const settleQ = db.collection(Collections.settlements);
  const settleSnap = await settleQ.get();

  let stampedTotalPaise = 0;
  let settlementRows = 0;
  let earliest: Date | null = null;
  let latest: Date | null = null;
  for (const d of settleSnap.docs) {
    const s = d.data() as SettlementDoc;
    const created = s.createdAt?.toDate?.() ?? null;
    if (bounds?.since && created && created < bounds.since) continue;
    if (bounds?.until && created && created > bounds.until) continue;
    stampedTotalPaise += s.platformRevenuePaise ?? 0;
    settlementRows += 1;
    if (created) {
      if (!earliest || created < earliest) earliest = created;
      if (!latest || created > latest) latest = created;
    }
  }

  // Find the platform_revenue account id(s) — platform_revenue is
  // ownerId=null, so there's exactly one in the normal case.
  const accSnap = await db
    .collection(Collections.ledgerAccounts)
    .where("type", "==", "platform_revenue")
    .get();
  const accountIds = accSnap.docs
    .filter((d) => (d.data() as LedgerAccountDoc).ownerId === null)
    .map((d) => d.id);

  let ledgerTotalPaise = 0;
  let ledgerRows = 0;
  if (accountIds.length > 0) {
    // Firestore doesn't support `in` with > 10 values, but platform_revenue
    // is a single-account type (ownerId=null) so one query covers it.
    for (const accountId of accountIds) {
      const entrySnap = await db
        .collection(Collections.ledgerEntries)
        .where("accountId", "==", accountId)
        .get();
      for (const d of entrySnap.docs) {
        const e = d.data() as LedgerEntryDoc;
        const created = e.createdAt?.toDate?.() ?? null;
        if (bounds?.since && created && created < bounds.since) continue;
        if (bounds?.until && created && created > bounds.until) continue;
        // Ledger stores credits to platform_revenue as negative (money
        // flowing IN to the account). Flip sign so this sum is a
        // positive total of revenue accrued.
        ledgerTotalPaise += -e.amountPaise;
        ledgerRows += 1;
        if (created) {
          if (!earliest || created < earliest) earliest = created;
          if (!latest || created > latest) latest = created;
        }
      }
    }
  }

  return {
    stampedTotalPaise,
    ledgerTotalPaise,
    deltaPaise: stampedTotalPaise - ledgerTotalPaise,
    settlementRows,
    ledgerRows,
    windowStart: earliest,
    windowEnd: latest,
  };
}
