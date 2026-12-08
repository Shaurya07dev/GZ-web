import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountDeletionService } from "@/services/accountDeletionService";

const MY_KEY = ["my-account-deletion"] as const;
const ADMIN_KEY = ["admin-account-deletions"] as const;

export function useMyAccountDeletion() {
  return useQuery({
    queryKey: MY_KEY,
    queryFn: () => accountDeletionService.myStatus(),
  });
}

export function useRequestAccountDeletionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => accountDeletionService.request(reason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MY_KEY }),
  });
}

export function useCancelAccountDeletionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => accountDeletionService.cancel(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MY_KEY }),
  });
}

export function useAdminAccountDeletions() {
  return useQuery({
    queryKey: ADMIN_KEY,
    queryFn: () => accountDeletionService.list(),
  });
}

export function useApproveAccountDeletionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, note }: { userId: string; note?: string | null }) =>
      accountDeletionService.approve(userId, note ?? null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ADMIN_KEY }),
  });
}

export function useRejectAccountDeletionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, note }: { userId: string; note?: string | null }) =>
      accountDeletionService.reject(userId, note ?? null),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ADMIN_KEY }),
  });
}
