import { http } from "@/lib/api";

// User-facing account deletion flow + admin queue. Backend:
// account-deletion.controller.ts. Scope: for customer / artist /
// aggregator — admins can't request deletion of their own account
// from the app.

export type AccountDeletionStatus = "none" | "pending" | "approved" | "rejected";

export interface AccountDeletionRequest {
  userId: string;
  userName: string;
  userEmail: string;
  userRole: "customer" | "artist" | "aggregator" | "admin";
  reason: string;
  requestedAt: string;
  status: Exclude<AccountDeletionStatus, "none">;
  decidedAt: string | null;
  decisionNote: string | null;
}

export const accountDeletionService = {
  myStatus: () => http.get<{ status: AccountDeletionStatus }>("/v1/account/deletion"),
  request: (reason: string) => http.post<{ status: "pending" }>("/v1/account/deletion", { reason }),
  cancel: () => http.delete<{ status: "none" }>("/v1/account/deletion"),

  list: () => http.get<{ requests: AccountDeletionRequest[] }>("/v1/admin/account-deletions"),
  approve: (userId: string, note?: string | null) =>
    http.post<{ userId: string; status: "approved" }>(
      `/v1/admin/account-deletions/${encodeURIComponent(userId)}/approve`,
      { note: note ?? null },
    ),
  reject: (userId: string, note?: string | null) =>
    http.post<{ userId: string; status: "rejected" }>(
      `/v1/admin/account-deletions/${encodeURIComponent(userId)}/reject`,
      { note: note ?? null },
    ),
};
