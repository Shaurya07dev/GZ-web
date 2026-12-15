import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  adminEwayBillsService,
  type CancelEwayBillInput,
  type ExtendEwayBillInput,
} from "@/services/adminEwayBillsService";

export function useAdminEwayBills() {
  return useQuery({
    queryKey: ["admin-eway-bills"],
    queryFn: () => adminEwayBillsService.list(),
  });
}

export function useCancelEwayBillMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CancelEwayBillInput) =>
      adminEwayBillsService.cancel(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-eway-bills"] });
    },
  });
}

export function useExtendEwayBillMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ExtendEwayBillInput) =>
      adminEwayBillsService.extend(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-eway-bills"] });
    },
  });
}

// Re-attempt EWB for a holding whose delivery challan has none. Also
// pushes the number to Shiprocket if generation succeeds. Invalidates
// the reservations table (the DC column downloads the fresh PDF with
// the number on it) and the EWB audit log (new attempt appears).
export function useRetryHoldingEwayBillMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ holdingId, leg }: { holdingId: string; leg?: "inbound" | "return" }) =>
      adminEwayBillsService.retryHolding(holdingId, leg ?? "inbound"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-eway-bills"] });
      qc.invalidateQueries({ queryKey: ["admin-reservations"] });
    },
  });
}
