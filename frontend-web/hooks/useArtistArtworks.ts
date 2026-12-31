import { notify } from "@/lib/notify";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  artistDashboardService,
  type SubmitArtworkInput,
} from "@/services/artistDashboardService";

// Named distinctly from hooks/useArtistProfile.ts's useArtistArtworks(id) —
// that one fetches ANOTHER artist's public listings (marketplace "more from
// this artist" rail); this one is the logged-in artist's own dashboard list.
export function useArtistDashboardArtworks() {
  return useQuery({
    queryKey: ["artist-artworks"],
    queryFn: () => artistDashboardService.listArtworks(),
  });
}

// Submitting changes the pending-approval count (KPI tile) and the activity
// feed, so both get invalidated alongside the artworks list itself.
export function useSubmitArtworkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SubmitArtworkInput) =>
      artistDashboardService.submitArtwork(input),
    onError: notify.error("Couldn't save the artwork"),
    onSuccess: (artwork, input) => {
      notify.success(
        input.mode === "draft" ? "Draft saved" : "Submitted for review",
        input.mode === "draft" ? `"${artwork.title}" is in your drafts.` : `"${artwork.title}" is with the curation team — you'll get an email when it's decided.`,
      );
      queryClient.invalidateQueries({ queryKey: ["artist-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["artist-kpis"] });
      queryClient.invalidateQueries({ queryKey: ["artist-activity"] });
      queryClient.invalidateQueries({ queryKey: ["artist-penalties"] });
      queryClient.invalidateQueries({ queryKey: ["artist-wallet"] });
    },
  });
}

// Editing an existing listing. Same invalidations as submitting: the list,
// the KPI tile and the activity feed all reflect it. When `mode: "review"`
// is passed, the service also flips the draft/returned piece to
// pending_approval — toast copy reflects that instead of a plain "saved".
export function useUpdateArtworkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof artistDashboardService.updateArtwork>[0]) =>
      artistDashboardService.updateArtwork(input),
    onError: notify.error("Couldn't save your changes"),
    onSuccess: (artwork, input) => {
      if (input.mode === "review") {
        notify.success(
          "Submitted for review",
          `"${artwork.title}" is with the curation team — you'll get an email when it's decided.`,
        );
        // KPI tile tracks pending-approval count, which just changed.
        queryClient.invalidateQueries({ queryKey: ["artist-kpis"] });
      } else {
        notify.success("Changes saved", `"${artwork.title}" has been updated.`);
      }
      queryClient.invalidateQueries({ queryKey: ["artist-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["artist-activity"] });
      queryClient.invalidateQueries({ queryKey: ["artwork"] });
    },
  });
}

// Off-platform sale fees owed but not yet charged. Read on the Add Artwork
// form (so the artist sees the fee before listing) and after marking a piece
// sold elsewhere.
export function useArtistPenalties() {
  return useQuery({
    queryKey: ["artist-penalties"],
    queryFn: () => artistDashboardService.listPenalties(),
  });
}

// Marking a piece sold elsewhere removes it from every GalleryZone channel
// and queues a fee, so the artworks list, KPIs, activity feed and penalty
// list all go stale at once.
export function useMarkSoldElsewhereMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (artworkId: string) =>
      artistDashboardService.markSoldElsewhere(artworkId),
    onError: notify.error("Couldn't mark this artwork as sold elsewhere"),
    onSuccess: (artwork) => {
      notify.success("Marked as sold elsewhere", `"${artwork.title}" has left every GalleryZone channel; the off-platform fee goes to admin review.`);
      queryClient.invalidateQueries({ queryKey: ["artist-artworks"] });
      queryClient.invalidateQueries({ queryKey: ["artist-kpis"] });
      queryClient.invalidateQueries({ queryKey: ["artist-activity"] });
      queryClient.invalidateQueries({ queryKey: ["artist-penalties"] });
    },
  });
}
