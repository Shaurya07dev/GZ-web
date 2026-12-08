// Pre-launch "Report an issue" feedback. Behind the BETA chip in the
// header; any signed-in user can file one. Admins triage at
// /admin/bug-reports and filter by the fixed category list so the
// inbox stays scannable even at hundreds of reports a week.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  type BugReportCategory,
  type BugReportDoc,
  type BugReportStatus,
  Collections,
} from "./collections.ts";
import { DbError } from "./errors.ts";

export class BugReportError extends DbError {}

export const bugReportCategories = [
  "payment",
  "shipping",
  "nfc",
  "coa",
  "onboarding",
  "profile",
  "listing",
  "other",
] as const satisfies readonly BugReportCategory[];

export const bugReportStatuses = ["new", "triaged", "resolved"] as const satisfies readonly BugReportStatus[];

export const BUG_REPORT_DESCRIPTION_MAX = 2000;

export interface BugReportView {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userRole: BugReportDoc["userRole"];
  category: BugReportCategory;
  description: string;
  pagePath: string | null;
  screenshotPath: string | null;
  userAgent: string | null;
  status: BugReportStatus;
  adminNote: string | null;
  createdAt: string;
  triagedAt: string | null;
  resolvedAt: string | null;
}

export interface NewBugReport {
  userId: string | null;
  userEmail: string | null;
  userRole: BugReportDoc["userRole"];
  category: BugReportCategory;
  description: string;
  pagePath: string | null;
  screenshotPath: string | null;
  userAgent: string | null;
}

function clean(input: NewBugReport): NewBugReport {
  const description = input.description.trim();
  if (!description) throw new BugReportError("Describe the issue");
  if (description.length > BUG_REPORT_DESCRIPTION_MAX)
    throw new BugReportError(`Keep the description under ${BUG_REPORT_DESCRIPTION_MAX} characters`);
  if (!bugReportCategories.includes(input.category))
    throw new BugReportError("Pick a category");
  return {
    ...input,
    description,
    pagePath: input.pagePath?.trim() || null,
    userAgent: input.userAgent?.trim()?.slice(0, 400) || null,
  };
}

export async function submitBugReport(db: Firestore, input: NewBugReport): Promise<{ id: string }> {
  const payload = clean(input);
  const doc: BugReportDoc = {
    ...payload,
    status: "new",
    adminNote: null,
    createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    triagedAt: null,
    resolvedAt: null,
  };
  const ref = await db.collection(Collections.bugReports).add(doc);
  return { id: ref.id };
}

const iso = (t: FirebaseFirestore.Timestamp | null | undefined): string | null =>
  t && typeof t.toDate === "function" ? t.toDate().toISOString() : null;

export async function listBugReports(db: Firestore, limit = 300): Promise<BugReportView[]> {
  const snap = await db.collection(Collections.bugReports).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs.map((d) => {
    const doc = d.data() as BugReportDoc;
    return {
      id: d.id,
      userId: doc.userId,
      userEmail: doc.userEmail,
      userRole: doc.userRole,
      category: doc.category,
      description: doc.description,
      pagePath: doc.pagePath,
      screenshotPath: doc.screenshotPath,
      userAgent: doc.userAgent,
      status: doc.status,
      adminNote: doc.adminNote,
      createdAt: iso(doc.createdAt) ?? new Date(0).toISOString(),
      triagedAt: iso(doc.triagedAt),
      resolvedAt: iso(doc.resolvedAt),
    } satisfies BugReportView;
  });
}

export function countOpenByCategory(reports: Pick<BugReportView, "category" | "status">[]): Record<BugReportCategory, number> {
  const counts: Record<BugReportCategory, number> = {
    payment: 0,
    shipping: 0,
    nfc: 0,
    coa: 0,
    onboarding: 0,
    profile: 0,
    listing: 0,
    other: 0,
  };
  for (const r of reports) if (r.status !== "resolved") counts[r.category] += 1;
  return counts;
}

export async function setBugReportStatus(
  db: Firestore,
  id: string,
  status: BugReportStatus,
  adminNote: string | null,
): Promise<void> {
  const ref = db.collection(Collections.bugReports).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new BugReportError(`No bug report ${id}`);
  const now = FieldValue.serverTimestamp();
  const patch: Record<string, unknown> = { status, adminNote: adminNote ?? null };
  if (status === "triaged") patch.triagedAt = now;
  if (status === "resolved") {
    patch.resolvedAt = now;
    if (!(snap.data() as BugReportDoc).triagedAt) patch.triagedAt = now;
  }
  if (status === "new") {
    patch.triagedAt = null;
    patch.resolvedAt = null;
  }
  await ref.update(patch);
}
