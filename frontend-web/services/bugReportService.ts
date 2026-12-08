import { http } from "@/lib/api";

// Pre-launch "Report an issue" form behind the BETA chip, and the admin
// inbox for the reports. Backend: bug-reports.controller.ts.

export const BUG_REPORT_CATEGORIES = [
  { value: "payment", label: "Payment / Refund" },
  { value: "shipping", label: "Shipping / Delivery" },
  { value: "nfc", label: "NFC tag / Lock" },
  { value: "coa", label: "Certificate / Display card" },
  { value: "onboarding", label: "Signup / Login" },
  { value: "profile", label: "Profile / KYC / Verification" },
  { value: "listing", label: "Artwork listing / Upload" },
  { value: "other", label: "Something else" },
] as const;

export type BugReportCategory = (typeof BUG_REPORT_CATEGORIES)[number]["value"];
export type BugReportStatus = "new" | "triaged" | "resolved";

export const BUG_REPORT_CATEGORY_LABEL = Object.fromEntries(
  BUG_REPORT_CATEGORIES.map((c) => [c.value, c.label]),
) as Record<BugReportCategory, string>;

export const BUG_REPORT_DESCRIPTION_MAX = 2000;

export interface NewBugReport {
  category: BugReportCategory;
  description: string;
  pagePath?: string | null;
  screenshotPath?: string | null;
  userAgent?: string | null;
}

export interface BugReport {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userRole: "customer" | "artist" | "aggregator" | "admin" | null;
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

export interface BugReportList {
  reports: BugReport[];
  openByCategory: Record<BugReportCategory, number>;
}

export const bugReportService = {
  submit: (input: NewBugReport) => http.post<{ id: string }>("/v1/support/bug-reports", input),

  list: (filter: { category?: BugReportCategory | null; status?: BugReportStatus | null } = {}) =>
    http.get<BugReportList>("/v1/admin/bug-reports", {
      params: { category: filter.category ?? undefined, status: filter.status ?? undefined },
    }),

  setStatus: (id: string, status: BugReportStatus, adminNote?: string | null) =>
    http.patch<{ id: string; status: BugReportStatus }>(
      `/v1/admin/bug-reports/${encodeURIComponent(id)}`,
      { status, adminNote: adminNote ?? null },
    ),
};
