// Earnings-above-5L flag + finance reports — Firestore version. Report
// "generation" computes real aggregates on demand, same as the Postgres
// version — no rendering pipeline, no persistence table yet.

import { AggregateField, type Firestore } from "firebase-admin/firestore";
import { shouldFlagEarningsAbove5L, type PricingRates } from "@galleryzone/domain";
import { artistSalesSoFar } from "./artist-sales.ts";
import { Collections, userProfileCol } from "./collections.ts";
import { DbError } from "./errors.ts";

export class ReportError extends DbError {}

export async function setEarningsAbove5L(db: Firestore, userId: string, value: boolean): Promise<void> {
  const ref = db.collection(userProfileCol(userId)).doc("data");
  const snap = await ref.get();
  if (!snap.exists) throw new ReportError(`No profile for user ${userId}`);
  await ref.update({ earningsAbove5L: value });
}

/**
 * Suggests the flag from this financial year's recorded sales (the same total
 * that decides whether TDS is withheld). An admin still confirms it via
 * setEarningsAbove5L().
 */
export async function suggestEarningsAbove5L(db: Firestore, artistId: string, rates: PricingRates, asOf: Date = new Date()): Promise<boolean> {
  return shouldFlagEarningsAbove5L(await artistSalesSoFar(db, artistId, asOf), rates);
}

export type ReportType = "sales" | "settlements" | "gst";

export interface ReportRow {
  type: ReportType;
  generatedAt: Date;
  totalOrders: number;
  totalGstPaise: number;
  totalSettledPaise: number;
}

export async function listReports(): Promise<ReportRow[]> {
  // No persistence table for generated reports yet — same Phase 4+ open
  // decision as the Postgres version.
  return [];
}

export async function generateReport(db: Firestore, type: ReportType): Promise<ReportRow> {
  // Totalled by Firestore, so the report does not read every order and settlement.
  const [orders, settlements] = await Promise.all([
    db.collection(Collections.orders).aggregate({ count: AggregateField.count(), gst: AggregateField.sum("gstPaise") }).get(),
    db.collection(Collections.settlements).aggregate({ settled: AggregateField.sum("artistAmountPaise") }).get(),
  ]);

  return { type, generatedAt: new Date(), totalOrders: orders.data().count, totalGstPaise: orders.data().gst, totalSettledPaise: settlements.data().settled };
}
