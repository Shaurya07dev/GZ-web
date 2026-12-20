import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adminOeuvreService } from "@/services/adminOeuvreService";

export function useAdminOeuvreUsers() {
  return useQuery({
    queryKey: ["admin-oeuvre-users"],
    queryFn: () => adminOeuvreService.listUsers(),
  });
}

export function useAdminOeuvreArtworks() {
  return useQuery({
    queryKey: ["admin-oeuvre-artworks"],
    queryFn: () => adminOeuvreService.listArtworks(),
  });
}

export function useAdminOeuvreTransfers() {
  return useQuery({
    queryKey: ["admin-oeuvre-transfers"],
    queryFn: () => adminOeuvreService.listTransfers(),
  });
}

export function useAdminOeuvreSettlements() {
  return useQuery({
    queryKey: ["admin-oeuvre-settlements"],
    queryFn: () => adminOeuvreService.listSettlements(),
  });
}

export function useAdminOeuvreUnlinkNfcMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ artworkId, reason }: { artworkId: string; reason: string }) =>
      adminOeuvreService.unlinkNfc(artworkId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-oeuvre-artworks"] });
    },
  });
}

export function useAdminOeuvreApproveMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (artworkId: string) => adminOeuvreService.approve(artworkId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-oeuvre-artworks"] }),
  });
}

export function useAdminOeuvreRejectMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ artworkId, reason }: { artworkId: string; reason: string }) =>
      adminOeuvreService.reject(artworkId, reason),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-oeuvre-artworks"] }),
  });
}

export function useAdminOeuvreMarkCommissionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ artworkId, isCommission }: { artworkId: string; isCommission: boolean }) =>
      adminOeuvreService.markCommission(artworkId, isCommission),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-oeuvre-artworks"] }),
  });
}
