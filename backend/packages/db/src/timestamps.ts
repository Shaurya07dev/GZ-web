// Safe Firestore Timestamp → Date conversion helpers. Audit 8.5.
//
// Collection docs declare fields like `assignedAt: Timestamp` (non-null
// in the schema). But a historically buggy write path could have
// landed a doc where that field is actually missing — and then
// `doc.assignedAt.toDate()` throws with "Cannot read properties of
// undefined (reading 'toDate')", which is a cryptic 500 for the user
// and no useful info for the on-call engineer. These helpers accept
// `unknown` and fall back to a sensible default or null, so the error
// surfaces as "field is missing on doc X" instead of a TypeError.
//
// Use when:
// - reading a field the schema says is non-null but legacy docs may
//   have written as undefined/null (assignedAt, createdAt, etc.);
// - converting inside a .toISOString() chain that feeds a DTO.
//
// Do NOT use for fields the schema correctly types as `Timestamp | null`
// — those should be handled explicitly at the call site.

import type { Timestamp } from "firebase-admin/firestore";

interface TimestampLike {
  toDate(): Date;
}

function isTimestampLike(v: unknown): v is TimestampLike {
  return typeof v === "object" && v !== null && typeof (v as { toDate?: unknown }).toDate === "function";
}

/** Safe `.toDate()` — returns `fallback` (or new Date(0)) on null,
 *  undefined, or a value that isn't a Timestamp. */
export function safeToDate(ts: Timestamp | null | undefined | unknown, fallback: Date = new Date(0)): Date {
  if (isTimestampLike(ts)) return ts.toDate();
  return fallback;
}

/** Same as safeToDate but returns null (not a fallback) on missing. */
export function safeToDateOrNull(ts: Timestamp | null | undefined | unknown): Date | null {
  if (isTimestampLike(ts)) return ts.toDate();
  return null;
}

/** Shortcut: `.toDate().toISOString()` with null-safety. */
export function safeToIso(ts: Timestamp | null | undefined | unknown): string | null {
  const d = safeToDateOrNull(ts);
  return d ? d.toISOString() : null;
}
