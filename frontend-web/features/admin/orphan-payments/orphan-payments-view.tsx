"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowRightLeft, Check, Trash2 } from "lucide-react";
import { AdminDataTable, type AdminDataTableColumn } from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { formatINR, cn } from "@/lib/utils";
import {
  useAdminOrphanPayments,
  useSetOrphanPaymentStatusMutation,
} from "@/hooks/useOrphanPayments";
import type {
  OrphanPayment,
  OrphanPaymentStatus,
} from "@/services/orphanPaymentsService";

const dateTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const STATUS_FILTERS: { value: OrphanPaymentStatus | "all"; label: string }[] = [
  { value: "new", label: "New" },
  { value: "refunded", label: "Refunded" },
  { value: "reinstated", label: "Reinstated" },
  { value: "ignored", label: "Ignored" },
  { value: "all", label: "Everything" },
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "border-transparent bg-gold text-[#171310]" : "border-border text-foreground/80 hover:border-gold/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function OrphanPaymentsView() {
  const [filter, setFilter] = useState<OrphanPaymentStatus | "all">("new");
  const { data, isPending, isError, refetch } = useAdminOrphanPayments();
  const setStatus = useSetOrphanPaymentStatusMutation();

  const rows = (data?.rows ?? []).filter((r) => (filter === "all" ? true : r.status === filter));
  const newCount = (data?.rows ?? []).filter((r) => r.status === "new").length;
  const openAmount = (data?.rows ?? [])
    .filter((r) => r.status === "new")
    .reduce((sum, r) => sum + r.amountPaise, 0);

  function act(row: OrphanPayment, next: OrphanPaymentStatus, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    const note = window.prompt("Optional note for the audit log (leave blank to skip)");
    setStatus.mutate(
      { id: row.id, status: next, adminNote: note?.trim() || null },
      {
        onSuccess: () => toast.success(`Marked ${next}`),
        onError: (e) => toast.error(e.message || "Could not update"),
      },
    );
  }

  const columns: AdminDataTableColumn<OrphanPayment>[] = [
    {
      key: "detectedAt",
      header: "Detected",
      render: (row) => <span className="text-sm whitespace-nowrap text-muted-foreground">{dateTime.format(new Date(row.detectedAt))}</span>,
      sortable: true,
      sortValue: (row) => row.detectedAt,
    },
    {
      key: "amount",
      header: "Captured",
      render: (row) => (
        <span className="font-mono text-sm font-medium tabular-nums text-amber-300">
          {formatINR(row.amountPaise / 100)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.amountPaise,
    },
    {
      key: "order",
      header: "Order",
      render: (row) => (
        <div className="min-w-0 space-y-0.5">
          <a
            href={`/admin/orders/${encodeURIComponent(row.orderId)}`}
            className="font-mono text-xs text-gold-bright hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {row.orderId}
          </a>
          {row.customerId && <p className="text-[11px] text-muted-foreground">buyer {row.customerId}</p>}
          {row.artworkId && <p className="text-[11px] text-muted-foreground">art {row.artworkId}</p>}
        </div>
      ),
    },
    {
      key: "razorpay",
      header: "Razorpay",
      render: (row) => (
        <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
          {row.providerPaymentId ? (
            <a
              href={`https://dashboard.razorpay.com/app/payments/${encodeURIComponent(row.providerPaymentId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground underline-offset-2 hover:underline"
            >
              {row.providerPaymentId}
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
          {row.method && <p className="text-[11px] text-muted-foreground">{row.method}</p>}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="min-w-0">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
              row.status === "new" && "border border-amber-400/40 bg-amber-400/10 text-amber-300",
              row.status === "refunded" && "border border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
              row.status === "reinstated" && "border border-sky-400/40 bg-sky-400/10 text-sky-300",
              row.status === "ignored" && "border border-muted bg-muted text-muted-foreground",
            )}
          >
            {row.status}
          </span>
          {row.adminNote && <p className="mt-1 text-xs text-muted-foreground">{row.adminNote}</p>}
          {row.resolvedAt && (
            <p className="mt-0.5 text-[10px] text-muted-foreground">
              by {row.resolvedBy ?? "?"} on {dateTime.format(new Date(row.resolvedAt))}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) =>
        row.status === "new" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={setStatus.isPending}
              onClick={() => act(row, "refunded", `Confirm: you've refunded ${formatINR(row.amountPaise / 100)} via Razorpay dashboard?`)}
            >
              <Check className="size-3.5" /> Refunded
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={setStatus.isPending}
              onClick={() => act(row, "reinstated", `Confirm: order ${row.orderId} is being reinstated (buyer still wants it)?`)}
            >
              <ArrowRightLeft className="size-3.5" /> Reinstated
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={setStatus.isPending}
              onClick={() => act(row, "ignored")}
            >
              <Trash2 className="size-3.5" /> Ignore
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={setStatus.isPending}
            onClick={() => act(row, "new")}
          >
            Reopen
          </Button>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {newCount > 0 && (
        <div className="flex items-center gap-3 rounded-md border border-amber-400/30 bg-amber-400/5 px-4 py-3">
          <AlertTriangle className="size-4 text-amber-300" aria-hidden />
          <p className="text-sm text-foreground">
            {newCount} orphan payment{newCount === 1 ? "" : "s"} waiting on reconciliation —{" "}
            <span className="font-mono font-semibold tabular-nums text-amber-300">
              {formatINR(openAmount / 100)}
            </span>{" "}
            total unmatched. Refund via Razorpay dashboard, or reinstate the order if the buyer still wants the piece.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        {STATUS_FILTERS.map((opt) => (
          <Chip key={opt.value} active={filter === opt.value} onClick={() => setFilter(opt.value)}>
            {opt.label}
            {opt.value === "new" && newCount > 0 && (
              <span className={cn("text-xs tabular-nums", filter === opt.value ? "text-[#171310]/70" : "text-gold-bright")}>
                {newCount}
              </span>
            )}
          </Chip>
        ))}
      </div>

      {isError ? (
        <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
          Couldn&apos;t load orphan payments.{" "}
          <button type="button" onClick={() => refetch()} className="text-gold-bright hover:underline">
            Try again
          </button>
        </div>
      ) : (
        <AdminDataTable
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          isLoading={isPending}
          searchPlaceholder="Search order, buyer, artwork or Razorpay id"
          searchValue={(row) => `${row.orderId} ${row.customerId ?? ""} ${row.artworkId ?? ""} ${row.providerPaymentId ?? ""}`}
          emptyIcon={AlertTriangle}
          emptyTitle={filter === "new" ? "Nothing waiting" : "No rows here"}
          emptyDescription="Orphan captures (money landed after cancel) appear here as the webhook detects them."
        />
      )}
    </div>
  );
}
