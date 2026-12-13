import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  orphanPaymentsService,
  type OrphanPaymentStatus,
} from "@/services/orphanPaymentsService";

const KEY = ["admin-orphan-payments"] as const;

export function useAdminOrphanPayments() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => orphanPaymentsService.list(),
  });
}

export function useSetOrphanPaymentStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, adminNote }: { id: string; status: OrphanPaymentStatus; adminNote?: string | null }) =>
      orphanPaymentsService.setStatus(id, status, adminNote ?? null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
