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
      key: "price",
      header: "Price",
      render: (row) =>
        row.givingPricePaise > 0 ? (
          <span className="text-sm tabular-nums text-foreground">
            {formatInr(row.givingPricePaise)}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
      sortable: true,
      sortValue: (r) => r.givingPricePaise,
    },
    {
      key: "fee",
      header: "Fee",
      render: (row) => {
        if (row.givingPricePaise <= 0) return <span className="text-xs text-muted-foreground">—</span>;
        const paid = row.feeStatus === "paid";
        return (
          <div className="flex flex-col items-start">
            <span className="text-sm tabular-nums text-foreground">{formatInr(row.feeAmountPaise)}</span>
            <span
              className={cn(
                "inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium capitalize",
                paid
                  ? "border border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
                  : row.feeStatus === "unpaid"
                  ? "border border-amber-400/40 bg-amber-400/10 text-amber-300"
                  : "border border-muted-foreground/30 bg-muted/10 text-muted-foreground",
              )}
            >
              {row.feeStatus.replace("_", " ")}
            </span>
          </div>
        );
      },
      sortable: true,
      sortValue: (r) => (r.feeStatus === "paid" ? 1 : 0),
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
        description="Full audit log of every ownership transfer. Pending transfers expire after 30 days. The 5% resale fee split is 2% artist royalty + 3% platform, captured before the recipient can accept."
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
          {
            key: "fee",
            label: "Fee",
            options: [
              { value: "unpaid", label: "Fee unpaid" },
              { value: "paid", label: "Fee paid" },
            ],
            matches: (r, value) => r.feeStatus === value,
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

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
