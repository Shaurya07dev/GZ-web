"use client";

import { ScrollText } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { useAdminOeuvreTransfers } from "@/hooks/useAdminOeuvre";
import { cn } from "@/lib/utils";
import type { AdminOeuvreTransfer } from "@/services/adminOeuvreService";

export default function AdminOeuvreTransfersPage() {
  const { data, isPending } = useAdminOeuvreTransfers();
  const rows = data?.transfers ?? [];

  const columns: AdminDataTableColumn<AdminOeuvreTransfer>[] = [
    {
      key: "artwork",
      header: "Artwork",
      render: (row) => (
        <span className="truncate text-sm font-medium text-foreground">{row.artworkTitle}</span>
      ),
      sortable: true,
      sortValue: (r) => r.artworkTitle,
    },
    {
      key: "from",
      header: "From",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{row.fromDisplayName}</p>
          <p className="truncate text-xs text-muted-foreground">{row.fromEmail}</p>
        </div>
      ),
    },
    {
      key: "to",
      header: "To",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">
            {row.toDisplayName ?? <span className="text-muted-foreground">Invite pending</span>}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {row.toEmail ?? row.toContact.email ?? row.toContact.phone ?? ""}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
            row.status === "accepted" && "border border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
            row.status === "pending" && "border border-gold/40 bg-gold/10 text-gold-bright",
            (row.status === "rejected" || row.status === "expired" || row.status === "cancelled") &&
              "border border-red-500/40 bg-red-500/10 text-red-300",
          )}
        >
          {row.status}
        </span>
      ),
      sortable: true,
      sortValue: (r) => r.status,
    },
    {
      key: "initiated",
      header: "Initiated",
      render: (row) => (
        <span className="text-xs text-muted-foreground">{formatDateTime(row.initiatedAt)}</span>
      ),
      sortable: true,
      sortValue: (r) => -new Date(r.initiatedAt).getTime(),
    },
    {
      key: "decided",
      header: "Decided",
      render: (row) =>
        row.decidedAt ? (
          <span className="text-xs text-muted-foreground">{formatDateTime(row.decidedAt)}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Oeuvre transfers"
        description="Full audit log of every ownership transfer. Pending transfers expire after 30 days."
      />
      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search by piece, sender, or recipient"
        searchValue={(r) =>
          `${r.artworkTitle} ${r.fromDisplayName} ${r.fromEmail} ${r.toDisplayName ?? ""} ${r.toEmail ?? ""} ${r.toContact.email ?? ""} ${r.toContact.phone ?? ""}`
        }
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              { value: "pending", label: "Pending" },
              { value: "accepted", label: "Accepted" },
              { value: "rejected", label: "Rejected" },
              { value: "expired", label: "Expired" },
              { value: "cancelled", label: "Cancelled" },
            ],
            matches: (r, value) => r.status === value,
          },
        ]}
        emptyTitle="No Oeuvre transfers yet"
        emptyDescription="Transfers appear here the first time a user passes a piece to someone else."
        emptyIcon={ScrollText}
      />
    </div>
  );
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
