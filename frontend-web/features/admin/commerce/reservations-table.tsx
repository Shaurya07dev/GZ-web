"use client";

import { useState } from "react";
import { Lock, Package } from "lucide-react";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { useAdminReservations } from "@/hooks/useAdminReservations";
import { formatINR, cn } from "@/lib/utils";
import type {
  AdminReservationRow,
  AdminReservationStatusFilter,
} from "@/services/adminReservationsService";
import { DownloadDeliveryChallanButton } from "@/components/shared/download-delivery-challan-button";

const STATUS_FILTERS: { value: AdminReservationStatusFilter; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "returned", label: "Cancelled / Returned" },
  { value: "all", label: "Everything" },
];

export function ReservationsTable() {
  const [statusFilter, setStatusFilter] = useState<AdminReservationStatusFilter>("active");
  const { data, isPending } = useAdminReservations(statusFilter);
  const rows = data?.rows ?? [];

  const totalEscrow = rows.reduce((sum, r) => sum + r.escrowedPaise, 0);

  const columns: AdminDataTableColumn<AdminReservationRow>[] = [
    {
      key: "artwork",
      header: "Artwork",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">
            {row.artworkTitle}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            by {row.artistName}
          </p>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.artworkTitle,
    },
    {
      key: "aggregator",
      header: "Reserved by",
      render: (row) => (
        <span className="text-sm text-foreground">{row.aggregatorName}</span>
      ),
      sortable: true,
      sortValue: (row) => row.aggregatorName,
    },
    {
      key: "advance",
      header: "Advance",
      render: (row) => (
        <span className="font-mono text-sm tabular-nums text-foreground">
          {formatINR(row.advancePaise / 100)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.advancePaise,
    },
    {
      key: "delivery",
      header: "Delivery deposit",
      render: (row) => (
        <span className="font-mono text-sm tabular-nums text-foreground">
          {formatINR(row.deliveryDepositPaise / 100)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.deliveryDepositPaise,
    },
    {
      key: "escrowed",
      header: "In escrow",
      render: (row) => (
        <span className="font-mono text-sm font-medium tabular-nums text-gold-bright">
          {formatINR(row.escrowedPaise / 100)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.escrowedPaise,
    },
    {
      key: "displayPrice",
      header: "Display price",
      render: (row) => (
        <span className="font-mono text-sm tabular-nums text-muted-foreground">
          {formatINR(row.displayPricePaise / 100)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.displayPricePaise,
    },
    {
      key: "paymentId",
      header: "Razorpay payment",
      render: (row) =>
        row.providerPaymentId ? (
          // Deep link to Razorpay dashboard — admin can click through
          // to verify the capture, refund, or dispute status. Audit 9.4.
          <a
            href={`https://dashboard.razorpay.com/app/payments/${encodeURIComponent(row.providerPaymentId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground underline-offset-2 hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.providerPaymentId}
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={cn(
            "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium",
            row.status === "reserved" && "border border-gold/40 bg-gold/10 text-gold-bright",
            row.status === "sold_pending_settlement" && "border border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
            row.status === "returned" && "border border-muted bg-muted text-muted-foreground",
          )}
        >
          {row.status === "sold_pending_settlement" ? "sold" : row.status}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.status,
    },
    {
      key: "challan",
      header: "Challan",
      render: (row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <DownloadDeliveryChallanButton holdingId={row.holdingId} leg="inbound" label="PDF" />
        </div>
      ),
    },
    {
      key: "window",
      header: "Window",
      render: (row) => (
        <div className="text-xs">
          <p className="text-foreground">
            Day{row.cycleMonth === 1 ? "" : "s"} in cycle {row.cycleMonth}/5
          </p>
          <p className="text-muted-foreground">
            {row.daysLeft} day{row.daysLeft === 1 ? "" : "s"} left
          </p>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.daysLeft,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter reservations by status">
        {STATUS_FILTERS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={statusFilter === opt.value}
            onClick={() => setStatusFilter(opt.value)}
            className={cn(
              "flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              statusFilter === opt.value
                ? "border-transparent bg-gold text-[#171310]"
                : "border-border text-foreground/80 hover:border-gold/50 hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {statusFilter === "active" && rows.length > 0 && (
        <div className="flex items-center gap-3 rounded-md border border-gold/30 bg-gold/5 px-4 py-3">
          <Lock className="size-4 text-gold-bright" aria-hidden />
          <p className="text-sm text-foreground">
            Total escrowed across {rows.length} active reservation
            {rows.length === 1 ? "" : "s"}:{" "}
            <span className="font-mono font-semibold tabular-nums text-gold-bright">
              {formatINR(totalEscrow / 100)}
            </span>
          </p>
        </div>
      )}

      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(row) => row.holdingId}
        searchPlaceholder="Search by artwork, aggregator, or payment id"
        searchValue={(row) =>
          `${row.artworkTitle} ${row.aggregatorName} ${row.artistName} ${row.providerPaymentId ?? ""}`
        }
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              { value: "reserved", label: "Reserved" },
              { value: "sold_pending_settlement", label: "Sold, settlement pending" },
            ],
            matches: (row, value) => row.status === value,
          },
        ]}
        emptyTitle="No active reservations"
        emptyDescription="When an aggregator reserves a piece and the Razorpay payment captures, it shows up here with the full money flow."
        emptyIcon={Package}
      />
    </div>
  );
}
