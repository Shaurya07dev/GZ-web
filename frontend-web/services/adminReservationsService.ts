// Admin API for active aggregator reservations — the money-flow visibility
// screen client flagged as missing on 28 Nov 2026. Backed by
// backend/apps/api/src/admin-reservations.controller.ts.

import { http } from "@/lib/api";

export type AdminReservationStatusFilter =
  | "active"
  | "reserved"
  | "sold_pending_settlement"
  | "returned"
  | "all";

export interface AdminReservationRow {
  holdingId: string;
  aggregatorId: string;
  aggregatorName: string;
  artistName: string;
  artworkId: string;
  artworkTitle: string;
  status: "reserved" | "sold_pending_settlement" | "returned";
  cycleMonth: number;
  advancePaise: number;
  deliveryDepositPaise: number;
  displayPricePaise: number;
  escrowedPaise: number;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  assignedAt: string;
  expiresAt: string;
  daysLeft: number;
  /** Whether admin's "Retry Pickup" button is actionable for this
   *  row — true once the inbound shipment's Shiprocket shipmentId is
   *  stored on the holding. */
  canRetryInboundPickup: boolean;
  inboundShiprocketStage: string | null;
}

export const adminReservationsService = {
  // Static path so the client-routes checker can resolve the URL; axios
  // leaves undefined params out of the wire request, so "active" (the
  // backend's own default) sends no query string.
  list: (status: AdminReservationStatusFilter = "active"): Promise<{ rows: AdminReservationRow[] }> =>
    http.get<{ rows: AdminReservationRow[] }>("/v1/admin/reservations", {
      params: { status: status === "active" ? undefined : status },
    }),

  // Unwinds a reservation without touching Shiprocket — for when the
  // piece never physically moved (pickup failed, Razorpay refunded off
  // platform, admin needs the ledger + marketplace cleaned up).
  forceReturn: (holdingId: string, reason: string): Promise<{ holdingId: string; refundedPaise: number }> =>
    http.post<{ holdingId: string; refundedPaise: number }>(
      `/v1/admin/reservations/${encodeURIComponent(holdingId)}/force-return`,
      { reason },
    ),

  // Ask Shiprocket to re-dispatch a pickup for a PICKUP EXCEPTION
  // holding. Requires the holding to have a stored inbound/return
  // Shiprocket shipmentId; see AdminReservationRow.canRetryInboundPickup.
  retryPickup: (holdingId: string, leg: "inbound" | "return" = "inbound"): Promise<{ holdingId: string; leg: "inbound" | "return"; pickupScheduledDate: string | null }> =>
    http.post<{ holdingId: string; leg: "inbound" | "return"; pickupScheduledDate: string | null }>(
      `/v1/admin/reservations/${encodeURIComponent(holdingId)}/retry-pickup`,
      { leg },
    ),
};
