import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminService } from "@/services/adminService";
import type { UserRole, UserStatus } from "@/types/admin";

// One list hook, parameterised by role — the Artists / Aggregators /
// Customers pages differ only in that filter, so they share this rather than
// each getting a near-identical hook. `role ?? "all"` keeps the query key
// stably hashable instead of embedding an undefined slot.
export function useAdminUsers(role?: UserRole) {
  return useQuery({
    queryKey: ["admin-users", role ?? "all"],
    queryFn: () => adminService.listUsers(role),
  });
}

export function useAdminUser(userId: string) {
  return useQuery({
    queryKey: ["admin-user", userId],
    queryFn: () => adminService.getUser(userId),
    enabled: Boolean(userId),
  });
}

// Person-detail pages: bundles the AdminUser row with the role-specific
// record their page actually renders (portfolio/holdings/orders), through
// adminService instead of the page importing lib/mock-data/* fixtures.
//
// `refetchOnMount: "always"` + `staleTime: 0` on every admin detail hook:
// client flag 19 Nov 2026 — browser was serving stale cached data when
// navigating between artist detail pages (e.g. clicking Mouriyan Gandhi
// opened Yata sai Pawan's page). The HTTP cache was one culprit (fixed
// server-side with no-store on /v1/admin/*), but TanStack's default
// 5-minute staleTime could still return cached results before refetching,
// making the stale data flash on-screen. Forcing a refetch on every mount
// kills the flash; the server's own cache hints (none) decide the rest.
export function useAdminArtistPortfolio(userId: string) {
  return useQuery({
    queryKey: ["admin-artist-portfolio", userId],
    queryFn: () => adminService.getArtistPortfolio(userId),
    enabled: Boolean(userId),
    refetchOnMount: "always",
    staleTime: 0,
  });
}

export function useAdminAggregatorPortfolio(userId: string) {
  return useQuery({
    queryKey: ["admin-aggregator-portfolio", userId],
    queryFn: () => adminService.getAggregatorPortfolio(userId),
    enabled: Boolean(userId),
    refetchOnMount: "always",
    staleTime: 0,
  });
}

export function useAdminCustomerPortfolio(userId: string) {
  return useQuery({
    queryKey: ["admin-customer-portfolio", userId],
    queryFn: () => adminService.getCustomerPortfolio(userId),
    enabled: Boolean(userId),
    refetchOnMount: "always",
    staleTime: 0,
  });
}

// Suspend / activate. Also invalidates ["admin-users"] as a prefix, which
// covers every per-role list at once.
export function useSetUserStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, status }: { userId: string; status: UserStatus }) =>
      adminService.setUserStatus(userId, status),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
    },
  });
}

// Mark an artist as a TR (external-platform) partner, or clear the flag.
export function useSetUserExternalArtistMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, externalArtist }: { userId: string; externalArtist: boolean }) =>
      adminService.setUserExternalArtist(userId, externalArtist),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-artist-portfolio", userId] });
    },
  });
}

// Set (or clear) the artist's GalleryZone internal rating.
export function useSetUserGalleryzoneRatingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, galleryzoneRating }: { userId: string; galleryzoneRating: number | null }) =>
      adminService.setUserGalleryzoneRating(userId, galleryzoneRating),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-artist-portfolio", userId] });
      queryClient.invalidateQueries({ queryKey: ["artist-ratings-by-user"] });
    },
  });
}

/**
 * Toggle the §194-O TDS threshold flag — see adminApi.setUserEarningsAbove5L.
 * The backend emits no email on this change; the first settlement after the
 * flag flips is where the artist sees the deduction, which is the point.
 */
export function useSetUserEarningsAbove5LMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, value }: { userId: string; value: boolean }) =>
      adminService.setUserEarningsAbove5L(userId, value),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-artist-portfolio", userId] });
    },
  });
}

/**
 * Mark/unmark this user's Shiprocket pickup address verified. The
 * actual OTP step happens on Shiprocket's dashboard (no public API);
 * this toggle records the admin's confirmation so our UI stops
 * flagging the address as unverified.
 */
export function useSetUserPickupVerifiedMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, verified }: { userId: string; verified: boolean }) =>
      adminService.setUserPickupVerified(userId, verified),
    onSuccess: (_data, { userId }) => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      queryClient.invalidateQueries({ queryKey: ["admin-user", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-artist-portfolio", userId] });
      queryClient.invalidateQueries({ queryKey: ["admin-aggregator-portfolio", userId] });
    },
  });
}

