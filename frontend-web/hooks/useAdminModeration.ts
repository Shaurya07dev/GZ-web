import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminService } from "@/services/adminService";
import type { PayableAccountType } from "@/services/adminApi";
import type { QueueView } from "@/types/admin";
import type { ArtworkRarity } from "@/types/artwork";

// ---------------------------------------------------------------------------
// The three approval workflows. Every mutation here changes a pending-queue
// count, so every one of them additionally invalidates ["admin-kpis"] — the
// overview tiles and the shell's nav badges would otherwise keep claiming
// work is waiting that you just cleared.
//
// Removing the acted-on row from its queue is the call site's job via
// queryClient.setQueryData (spec §6) — these hooks only invalidate what the
// action provably changed elsewhere.
// ---------------------------------------------------------------------------

// --- artwork moderation ----------------------------------------------------

/** Pieces an admin has already approved or rejected. Only fetched once the Reviewed view is opened. */
export function useAdminReviewedArtworks(enabled: boolean) {
  return useQuery({
    queryKey: ["admin-reviewed-artworks"],
    queryFn: () => adminService.listReviewedArtworks(),
    enabled,
  });
}

export function useAdminPendingArtworks() {
  return useQuery({
    queryKey: ["admin-pending-artworks"],
    queryFn: () => adminService.listPendingArtworks(),
  });
}

export function useAdminPendingArtwork(artworkId: string) {
  return useQuery({
    queryKey: ["admin-pending-artwork", artworkId],
    queryFn: () => adminService.getPendingArtwork(artworkId),
    enabled: Boolean(artworkId),
  });
}

export function useApproveArtworkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ artworkId, rarity }: { artworkId: string; rarity: ArtworkRarity }) =>
      adminService.approveArtwork(artworkId, rarity),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-pending-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["admin-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useRejectArtworkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      artworkId,
      reason,
    }: {
      artworkId: string;
      reason: string;
    }) => adminService.rejectArtwork(artworkId, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-pending-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["admin-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

// --- KYC -------------------------------------------------------------------

export function useAdminKycQueue(view: QueueView = "waiting") {
  return useQuery({
    queryKey: ["admin-kyc-queue", view],
    queryFn: () => adminService.listKycQueue(view),
  });
}

export function useApproveKycMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminService.approveKyc(userId),
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: ["admin-kyc-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useRejectKycMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      adminService.rejectKyc(userId, reason),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-kyc-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

// --- GST -------------------------------------------------------------------

export function useAdminGstQueue(view: QueueView = "waiting") {
  return useQuery({
    queryKey: ["admin-gst-queue", view],
    queryFn: () => adminService.listGstQueue(view),
  });
}

export function useApproveGstMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminService.approveGst(userId),
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: ["admin-gst-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useRejectGstMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      adminService.rejectGst(userId, reason),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-gst-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

// --- Payout ----------------------------------------------------------------
// Independent approval workflow — the admin decides whether the bank account
// + IFSC the artist entered are safe to settle funds into. Introduced
// 19 Nov 2026 after the client flagged that KYC approval was covering
// everything; payout now has its own queue, state and decision history.

export function useAdminPayoutQueue(view: QueueView = "waiting") {
  return useQuery({
    queryKey: ["admin-payout-queue", view],
    queryFn: () => adminService.listPayoutQueue(view),
  });
}

export function useApprovePayoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => adminService.approvePayout(userId),
    onSuccess: (_data, userId) => {
      queryClient.invalidateQueries({ queryKey: ["admin-payout-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useRejectPayoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      adminService.rejectPayout(userId, reason),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-payout-queue"] });
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

// --- withdrawals -----------------------------------------------------------

export function useAdminWithdrawals() {
  return useQuery({
    queryKey: ["admin-withdrawals"],
    queryFn: () => adminService.listWithdrawals(),
  });
}

// Positive balances that admin can push without waiting for the user to
// file a request. Separate cache key from admin-withdrawals so a push
// invalidates both and the lists stay consistent.
export function useAdminPayableBalances(accountType: PayableAccountType = "artist_payable") {
  return useQuery({
    queryKey: ["admin-payable-balances", accountType],
    queryFn: () => adminService.listPayableBalances(accountType),
  });
}

/** Full bank details for a specific payable user — PII reveal,
 *  audit-logged server-side. Only fetched when the record-payment
 *  dialog is open. */
export function useAdminPayableBalanceBankDetails(ownerId: string | null) {
  return useQuery({
    queryKey: ["admin-payable-balance-bank", ownerId],
    queryFn: () => adminService.getPayableBalanceBankDetails(ownerId!),
    enabled: !!ownerId,
    // Sensitive data — don't cache between dialog opens.
    staleTime: 0,
    gcTime: 0,
  });
}

/** Ledger entries that add up to one user's balance — the breakdown
 *  admin opens from a row to see which sales contributed. */
export function useAdminPayableBalanceTransactions(
  accountType: PayableAccountType,
  ownerId: string | null,
) {
  return useQuery({
    queryKey: ["admin-payable-balance-txns", accountType, ownerId],
    queryFn: () =>
      adminService.listPayableBalanceTransactions(accountType, ownerId!),
    enabled: !!ownerId,
  });
}

/** Zero a test/seed balance via compensating ledger entry. Reason
 *  required; lands in the audit log. */
export function useWriteOffPayableBalanceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      ownerId: string;
      accountType: PayableAccountType;
      reason: string;
    }) => adminService.writeOffPayableBalance(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-payable-balances"] });
      queryClient.invalidateQueries({ queryKey: ["admin-payable-balance-txns"] });
    },
  });
}

export function usePushPayoutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      userId: string;
      accountType: PayableAccountType;
      amountRupees: number;
      reference?: string;
    }) => adminService.pushPayout(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-payable-balances"] });
      queryClient.invalidateQueries({ queryKey: ["admin-withdrawals"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useApproveWithdrawalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (withdrawalId: string) =>
      adminService.approveWithdrawal(withdrawalId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-withdrawals"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

export function useRejectWithdrawalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      withdrawalId,
      reason,
    }: {
      withdrawalId: string;
      reason: string;
    }) => adminService.rejectWithdrawal(withdrawalId, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-withdrawals"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

/** Move a failed automated payout back to pending so Approve can re-run.
 *  The ledger is already intact (markWithdrawalFailed reversed the
 *  discharge), so the retry starts from the real balance. */
export function useRetryWithdrawalMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (withdrawalId: string) => adminService.retryWithdrawal(withdrawalId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-withdrawals"] });
      queryClient.invalidateQueries({ queryKey: ["admin-kpis"] });
    },
  });
}

// --- Account deactivation ---------------------------------------------------

export function useAdminDeactivationRequests() {
  return useQuery({
    queryKey: ["admin-deactivations"],
    queryFn: () => adminService.listDeactivationRequests(),
  });
}

export function useDecideDeactivationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; approve: boolean; note?: string }) =>
      adminService.decideDeactivation(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-deactivations"] });
      // Approving suspends the account, so the people tables are stale too.
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
}

// --- Off-platform sale fees --------------------------------------------------

export function useAdminExternalSaleFees() {
  return useQuery({
    queryKey: ["admin-external-fees"],
    queryFn: () => adminService.listExternalSaleFees(),
  });
}

export function useDecideExternalSaleFeeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; approve: boolean; note?: string }) =>
      adminService.decideExternalSaleFee(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-external-fees"] });
      // The artist's own view of the fee changes with the decision.
      queryClient.invalidateQueries({ queryKey: ["artist-penalties"] });
    },
  });
}
