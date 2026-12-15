import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  adminReservationsService,
  type AdminReservationStatusFilter,
} from "@/services/adminReservationsService";

export function useAdminReservations(status: AdminReservationStatusFilter = "active") {
  return useQuery({
    queryKey: ["admin-reservations", status],
    queryFn: () => adminReservationsService.list(status),
  });
}

// Force-return a reservation the piece never moved on. Invalidates the
// reservations table (it disappears from "active", shows up in "returned")
// and the aggregator's holding/wallet views so escrow redraws correctly.
export function useForceReturnReservationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ holdingId, reason }: { holdingId: string; reason: string }) =>
      adminReservationsService.forceReturn(holdingId, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-reservations"] });
      queryClient.invalidateQueries({ queryKey: ["admin-aggregator-portfolio"] });
      queryClient.invalidateQueries({ queryKey: ["aggregator-holdings"] });
      queryClient.invalidateQueries({ queryKey: ["aggregator-wallet"] });
    },
  });
}

// Ask Shiprocket to re-attempt pickup for a holding stuck in PICKUP
// EXCEPTION. The next refetch will pick up any stage transition.
export function useRetryHoldingPickupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ holdingId, leg }: { holdingId: string; leg?: "inbound" | "return" }) =>
      adminReservationsService.retryPickup(holdingId, leg ?? "inbound"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-reservations"] });
    },
  });
}
