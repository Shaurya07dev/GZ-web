"use client";

import { useState } from "react";
import { FileWarning, Loader2, Lock, Package, Truck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import {
  useAdminReservations,
  useForceReturnReservationMutation,
  useRetryHoldingPickupMutation,
} from "@/hooks/useAdminReservations";
import { useRetryHoldingEwayBillMutation } from "@/hooks/useAdminEwayBills";
import { formatINR, cn } from "@/lib/utils";
import type {
  AdminReservationRow,
  AdminReservationStatusFilter,
} from "@/services/adminReservationsService";
import { DownloadDeliveryChallanButton } from "@/components/shared/download-delivery-challan-button";
import { Button } from "@/components/ui/button";
import { RejectReasonDialog } from "@/features/admin/reject-reason-dialog";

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

  // Force-return state — admin opens the reason dialog, types what
  // actually happened (Shiprocket cancel + Razorpay refund done, etc.),
  // the ledger unwinds and the piece goes back on the marketplace.
  const [returnTarget, setReturnTarget] = useState<AdminReservationRow | null>(null);
  const forceReturn = useForceReturnReservationMutation();

  // EWB retry — fires the admin endpoint that regenerates an e-way bill
  // for a holding whose delivery challan is still showing "NA". Captures
  // the row currently in flight so the spinner only lights its button.
  const retryEwb = useRetryHoldingEwayBillMutation();
  const [retryingEwbFor, setRetryingEwbFor] = useState<string | null>(null);

  // Shiprocket re-pickup — same per-row tracking so one spinner at a time.
  const retryPickup = useRetryHoldingPickupMutation();
  const [retryingPickupFor, setRetryingPickupFor] = useState<string | null>(null);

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
      render: (row) => {
        // Rows at or above the ₹50k threshold are the ones that NEED
        // an e-way bill on the DC. Below that we don't surface the
        // retry button — the "NA" on the PDF is correct and permanent.
        const needsEwb = row.displayPricePaise >= 50_000_00;
        const inFlight = retryingEwbFor === row.holdingId && retryEwb.isPending;
        return (
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <DownloadDeliveryChallanButton holdingId={row.holdingId} leg="inbound" label="PDF" />
            {needsEwb && (
              <Button
                variant="ghost"
                size="sm"
                disabled={inFlight}
                onClick={async () => {
                  setRetryingEwbFor(row.holdingId);
                  try {
                    const result = await retryEwb.mutateAsync({ holdingId: row.holdingId });
                    if (result.alreadyStamped) {
                      toast.info(`DC already has EWB ${result.ewbNo}`);
                    } else if (result.ewbNo) {
                      toast.success(
                        result.shiprocketUpdated
                          ? `EWB ${result.ewbNo} generated and pushed to Shiprocket`
                          : `EWB ${result.ewbNo} generated (Shiprocket label update failed — check audit log)`,
                      );
                    } else {
                      toast.error("EWB generation returned no number — check audit log for the attempt");
                    }
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "EWB retry failed");
                  } finally {
                    setRetryingEwbFor(null);
                  }
                }}
                title="Retry e-way bill generation for this holding's delivery challan"
              >
                {inFlight ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <FileWarning className="size-3.5" aria-hidden />
                )}
                EWB
              </Button>
            )}
          </div>
        );
      },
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
    {
      key: "actions",
      header: "Actions",
      render: (row) => {
        if (row.status !== "reserved") {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        // Retry Pickup is only useful while the inbound leg is still
        // in the pickup stage (no handoff yet). Once the courier has
        // the parcel, Shiprocket won't accept a re-dispatch.
        const canRetryPickup = row.canRetryInboundPickup && (row.inboundShiprocketStage ?? "pickup") === "pickup";
        const pickupInFlight = retryingPickupFor === row.holdingId && retryPickup.isPending;
        return (
          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {canRetryPickup && (
              <Button
                variant="outline"
                size="sm"
                disabled={pickupInFlight}
                onClick={async () => {
                  setRetryingPickupFor(row.holdingId);
                  try {
                    const result = await retryPickup.mutateAsync({ holdingId: row.holdingId });
                    toast.success(
                      result.pickupScheduledDate
                        ? `Pickup rescheduled for ${result.pickupScheduledDate}`
                        : "Pickup re-requested — Shiprocket didn't name a date; check their dashboard shortly",
                    );
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Re-pickup failed");
                  } finally {
                    setRetryingPickupFor(null);
                  }
                }}
                title="Ask Shiprocket to dispatch a courier for pickup again. Use after a PICKUP EXCEPTION — e.g. agent came too early, artist wasn't ready."
              >
                {pickupInFlight ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Truck className="size-3.5" aria-hidden />
                )}
                Retry pickup
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReturnTarget(row)}
              title="Unwind reservation without booking a return shipment. Use after you've refunded Razorpay and cancelled the Shiprocket order."
            >
              <Undo2 className="size-3.5" aria-hidden />
              Force return
            </Button>
          </div>
        );
      },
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

      <RejectReasonDialog
        open={returnTarget !== null}
        onOpenChange={(open) => {
          if (!open) setReturnTarget(null);
        }}
        title={
          returnTarget
            ? `Force return — ${returnTarget.artworkTitle}`
            : "Force return reservation"
        }
        description={
          returnTarget ? (
            <div className="space-y-2 text-sm">
              <p>
                Reverses the ledger (refunds{" "}
                <span className="font-mono font-semibold text-foreground">
                  {formatINR(returnTarget.escrowedPaise / 100)}
                </span>{" "}
                to <span className="font-medium">{returnTarget.aggregatorName}</span>
                &rsquo;s wallet), flips this holding to <em>returned</em>, puts the
                piece back on the marketplace.
              </p>
              <p className="text-muted-foreground">
                Does NOT book a Shiprocket return leg — use this when the piece
                never physically moved. Cancel the Shiprocket order and refund
                Razorpay separately before running this.
              </p>
            </div>
          ) : null
        }
        label="Why are you force-returning this reservation?"
        placeholder="Shiprocket pickup failed, Razorpay refunded manually, aggregator agreed to unwind…"
        confirmLabel="Force return"
        helpText="Recorded on the audit log. The aggregator gets a standard return email."
        presets={[
          "Shiprocket pickup failed, Razorpay refunded manually",
          "Aggregator asked to unwind, piece never dispatched",
          "Pricing dispute — reservation cancelled by mutual agreement",
        ]}
        isPending={forceReturn.isPending}
        onSubmit={async (reason) => {
          if (!returnTarget) return;
          try {
            await forceReturn.mutateAsync({ holdingId: returnTarget.holdingId, reason });
            toast.success(`Reservation unwound — ${formatINR(returnTarget.escrowedPaise / 100)} returned to ${returnTarget.aggregatorName}`);
            setReturnTarget(null);
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : "Couldn't force-return this reservation",
            );
          }
        }}
      />
    </div>
  );
}
