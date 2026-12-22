"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RejectReasonDialog } from "@/features/admin/reject-reason-dialog";
import {
  useAdminAdvanceOrderStatusMutation,
  useAdminFinishRevivedOrderMutation,
  useAdminReconcileOrderWithRazorpayMutation,
  useAdminRefundOrderMutation,
} from "@/hooks/useAdminCommerce";
import { isApiError } from "@/lib/api";
import { notify } from "@/lib/notify";
import { adminService } from "@/services/adminService";
import type { Order, OrderStatus } from "@/types/order";

// What the admin can do on this order right now, derived from its current
// status. Mirrors backend `orderStateMachine` in packages/domain: only the
// transitions on that graph are offered, so the UI can never queue a call
// the backend is going to reject. (See packages/domain/src/state-machine.ts.)
//
// Refund is offered on paid/confirmed/packed — delivered can't be refunded
// here because the piece has physically shipped; pending has never been
// paid; cancelled was already closed out.
function nextStatus(status: OrderStatus): OrderStatus | null {
  switch (status) {
    case "paid":
      return "confirmed";
    case "confirmed":
      return "packed";
    case "packed":
      return "transit";
    case "transit":
      return "delivered";
    default:
      return null;
  }
}

function advanceLabel(next: OrderStatus): string {
  switch (next) {
    case "confirmed":
      return "Mark as confirmed";
    case "packed":
      return "Mark as packed";
    case "transit":
      return "Mark as shipped";
    case "delivered":
      return "Mark as delivered";
    default:
      return "Advance status";
  }
}

const canRefund = (s: OrderStatus) =>
  s === "paid" || s === "confirmed" || s === "packed";

// "Cancel" only makes sense on orders that haven't been paid yet.
// Once money has moved, use "Refund order" instead — that goes through
// Razorpay and logs a refund, which cancel-from-pending doesn't.
const canCancelPending = (s: OrderStatus) => s === "pending";

// "Finish revived" only makes sense on paid orders — it runs settlement,
// Shiprocket booking, and buyer+artist notifications that normally fire
// automatically from markOrderPaid, but may have been skipped when an
// order was recovered via the direct-write revive script.
const canFinishRevived = (s: OrderStatus) => s === "paid";

/**
 * The "what admin can do about this order" strip, dropped into the admin
 * order detail page. One block per available action. Shows nothing when
 * the order is in a terminal state (delivered/cancelled/pending).
 *
 * 9 Nov 2026 — added after the full-flow audit found that (a) refund was
 * being done by hand in the Razorpay dashboard with no record on the
 * order, and (b) advance-status endpoint had no caller so dispatch was
 * invisible to buyers.
 */
export function AdminOrderActions({ order }: { order: Order }) {
  const { id: orderId, status } = order;
  const [refundOpen, setRefundOpen] = useState(false);
  const [cancelledByHand, setCancelledByHand] = useState(false);
  const [cancelRefused, setCancelRefused] = useState(false);
  // Offered only when we can't call the courier off ourselves, or just failed to.
  const askCancelledByHand = !order.shiprocketOrderId || cancelRefused;
  const refund = useAdminRefundOrderMutation(orderId);
  const advance = useAdminAdvanceOrderStatusMutation(orderId);
  const finishRevived = useAdminFinishRevivedOrderMutation(orderId);
  const reconcile = useAdminReconcileOrderWithRazorpayMutation(orderId);
  const next = nextStatus(status);

  if (!next && !canRefund(status) && !canFinishRevived(status) && !canCancelPending(status)) return null;

  return (
    <>
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-display text-base font-semibold text-foreground">
          Actions
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {next && (
            <Button
              onClick={() => {
                // Delivered-guard: backend refuses the first attempt
                // unless Shiprocket also reports delivered. We let the
                // first call go through; if it comes back with code
                // shiprocket_not_delivered we ask admin for an
                // explicit confirmation + retry with force:true.
                advance.mutate(next, {
                  onSuccess: () => toast.success(`Order ${advanceLabel(next).toLowerCase()}`),
                  onError: (error) => {
                    const message = error instanceof Error ? error.message : String(error);
                    // Use the structured ApiError.code, not the human-facing
                    // message — the server's detail string for this 409 is
                    // "Shiprocket stage: pickup (AWB ...)..." which does NOT
                    // contain the strings we previously substring-matched on.
                    // That bug meant admin saw a toast but no confirm dialog
                    // ever popped up, so they could never force-mark a parcel
                    // delivered when Shiprocket's tracker was stuck. Client
                    // report 22 Dec 2026 "The devine ocean" — AWB
                    // 19041994134502 stuck at pickup, parcel actually arrived.
                    const isShiprocketGuard =
                      isApiError(error) && error.code === "shiprocket_not_delivered";
                    if (next === "delivered" && isShiprocketGuard) {
                      const confirmed = window.confirm(
                        [
                          "Shiprocket has not reported this parcel as delivered yet.",
                          "",
                          "Only mark the order delivered if you've confirmed the piece physically reached the buyer (phoned them, got a photo, picked up in person, etc.).",
                          "",
                          "Click OK to mark delivered anyway. Cancel to go back.",
                        ].join("\n"),
                      );
                      if (!confirmed) return;
                      advance.mutate(
                        { to: "delivered", force: true },
                        {
                          onSuccess: () => toast.success("Order marked delivered (manual confirmation)"),
                          onError: (err) =>
                            toast.error(err instanceof Error ? err.message : "Could not advance status"),
                        },
                      );
                      return;
                    }
                    toast.error(message || "Could not advance status");
                  },
                });
              }}
              disabled={advance.isPending}
            >
              {advance.isPending && <Loader2 className="size-4 animate-spin" />}
              {advanceLabel(next)}
            </Button>
          )}
          {status === "packed" && (!order.trackingId || order.courierPending) && <BookingActions orderId={orderId} />}
          {canRefund(status) && (
            <Button
              variant="destructive"
              onClick={() => setRefundOpen(true)}
              disabled={refund.isPending}
            >
              {refund.isPending && <Loader2 className="size-4 animate-spin" />}
              Refund order
            </Button>
          )}
          {canCancelPending(status) && (
            <>
              {/* Ask Razorpay FIRST, before anyone hits Cancel pending. If the
                  gateway has a captured payment we never settled (webhook
                  missed, CSP swallowed the browser callback, etc.) this
                  promotes the order to paid through the same path the
                  webhook uses. Safe to run multiple times -- idempotent on
                  the markOrderPaid side. 14 Dec 2026 CSP incident. */}
              <Button
                variant="outline"
                onClick={() =>
                  reconcile.mutate(undefined, {
                    onSuccess: (data) => {
                      if (data.status === "paid" && data.action === "settled") {
                        toast.success("Order settled from Razorpay capture", {
                          description: `Payment ${data.providerPaymentId ?? ""} is now paid. Settlement + emails ran.`,
                          duration: 10_000,
                        });
                      } else if (data.status === "paid") {
                        toast.info("Already paid", {
                          description: "Nothing to do; the order is already marked paid.",
                        });
                      } else {
                        toast.info("No Razorpay capture found", {
                          description: data.message,
                          duration: 10_000,
                        });
                      }
                    },
                    onError: (error) =>
                      toast.error(
                        error instanceof Error
                          ? error.message
                          : "Reconcile failed",
                      ),
                  })
                }
                disabled={reconcile.isPending}
                title="Checks Razorpay for a captured payment on this order. If found, settles the order to paid without the webhook. If not, confirms the order is safe to cancel."
              >
                {reconcile.isPending && <Loader2 className="size-4 animate-spin" />}
                Reconcile with Razorpay
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const confirmed = window.confirm(
                    [
                      "Cancel this pending order?",
                      "",
                      "The order was created but never paid. Cancelling frees the artwork back onto the marketplace and marks the order cancelled.",
                      "",
                      "This is NOT a refund — if money captured, close this dialog and use Refund order instead.",
                      "",
                      "Tip: run \"Reconcile with Razorpay\" FIRST to catch a webhook that quietly failed.",
                    ].join("\n"),
                  );
                  if (!confirmed) return;
                  advance.mutate("cancelled", {
                    onSuccess: () => toast.success("Pending order cancelled"),
                    onError: (error) =>
                      toast.error(
                        error instanceof Error ? error.message : "Could not cancel order",
                      ),
                  });
                }}
                disabled={advance.isPending}
                title="Marks an unpaid order as cancelled. Does NOT refund (there's nothing to refund)."
              >
                {advance.isPending && <Loader2 className="size-4 animate-spin" />}
                Cancel pending order
              </Button>
            </>
          )}
          {canFinishRevived(status) && (
            <Button
              variant="outline"
              onClick={() =>
                finishRevived.mutate(undefined, {
                  onSuccess: (data) => {
                    const parts = [
                      `settlement: ${data.settlement ?? "?"}`,
                      `shiprocket: ${data.shiprocket ?? "?"}`,
                      `notifications: ${data.notifications ?? "?"}`,
                    ];
                    toast.success("Finish-revived completed", {
                      description: parts.join("\n"),
                      duration: 10_000,
                    });
                  },
                  onError: (error) =>
                    toast.error(
                      error instanceof Error
                        ? error.message
                        : "Finish-revived failed",
                    ),
                })
              }
              disabled={finishRevived.isPending}
              title="Fires settlement + Shiprocket booking + buyer/artist notifications. Safe to run multiple times — each sub-step is idempotent."
            >
              {finishRevived.isPending && <Loader2 className="size-4 animate-spin" />}
              Finish revived
            </Button>
          )}
        </div>
        {canFinishRevived(status) && (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Use &quot;Finish revived&quot; only on orders that were manually recovered
            via the backend revive script — it re-fires settlement, Shiprocket
            booking, and buyer + artist notifications. Normal paid orders have
            these already done and &quot;Finish revived&quot; will no-op on them.
          </p>
        )}
      </section>

      <RejectReasonDialog
        open={refundOpen}
        onOpenChange={setRefundOpen}
        title="Refund this order"
        description={
          <>
            This reverses the Razorpay charge on the captured payment and marks
            the order cancelled. The reason is written to the audit log and
            shown to the buyer in their account history.
            {askCancelledByHand && (
              <label className="mt-3 flex items-center gap-2 text-foreground">
                <input type="checkbox" checked={cancelledByHand} onChange={(event) => setCancelledByHand(event.target.checked)} />
                I cancelled the courier myself
              </label>
            )}
          </>
        }
        label="Reason for refund"
        placeholder="Why is this order being refunded?"
        confirmLabel="Issue refund"
        helpText="Recorded on the audit log. Refund is processed by Razorpay immediately."
        isPending={refund.isPending}
        onSubmit={(reason) =>
          refund.mutate({ reason, shipmentCancelledByHand: askCancelledByHand && cancelledByHand }, {
            onSuccess: () => {
              toast.success("Refund issued");
              setRefundOpen(false);
            },
            onError: (error) => {
              if (isApiError(error) && (error.code === "shipment_cancel_failed" || error.code === "shipment_needs_manual_cancel")) setCancelRefused(true);
              toast.error(
                error instanceof Error ? error.message : "Refund failed",
              );
            },
          })
        }
      />
    </>
  );
}

/** A packed order with no courier coming (BH-13). */
function BookingActions({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const [awb, setAwb] = useState("");
  const [carrier, setCarrier] = useState("");
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-order", orderId] });
    queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
  };
  const retry = useMutation({
    mutationFn: () => adminService.retryBooking(orderId),
    onSuccess: () => notify.success("Courier booked"),
    onError: notify.error("The booking failed again"),
    onSettled: refresh,
  });
  const manual = useMutation({
    mutationFn: () => adminService.enterAwb(orderId, { awb: awb.trim(), carrier: carrier.trim() }),
    onSuccess: () => notify.success("AWB recorded"),
    onError: notify.error("Couldn't record the AWB"),
    onSettled: refresh,
  });

  return (
    <div className="w-full space-y-2">
      <Button variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}>
        {retry.isPending && <Loader2 className="size-4 animate-spin" />}
        Retry booking
      </Button>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          manual.mutate();
        }}
      >
        <Input aria-label="AWB number" placeholder="AWB number" className="w-40" required value={awb} onChange={(event) => setAwb(event.target.value)} />
        <Input aria-label="Courier" placeholder="Courier" className="w-40" required value={carrier} onChange={(event) => setCarrier(event.target.value)} />
        <Button type="submit" variant="outline" disabled={manual.isPending}>Enter AWB</Button>
      </form>
    </div>
  );
}
