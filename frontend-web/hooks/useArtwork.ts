import { useQuery } from "@tanstack/react-query";
import { artworkService } from "@/services/artworkService";

// Query key convention per SAD §5.4: ['artwork', id].
export function useArtwork(id: string) {
  return useQuery({
    queryKey: ["artwork", id],
    queryFn: () => artworkService.get(id),
    enabled: Boolean(id),
  });
}

/**
 * Live reservation state for one artwork, so Buy Now is blocked while another
 * collector holds the piece (added 16 Nov 2026). Polled only while a hold
 * exists, to see it expire or clear; otherwise it is read on page view and on
 * window focus. The server's claim at checkout is what enforces the hold.
 */
export function useArtworkReservation(id: string) {
  return useQuery({
    queryKey: ["artwork", id, "reservation"],
    queryFn: () => artworkService.reservation(id),
    enabled: Boolean(id),
    // "always": coming back from checkout must not show the cached "no hold".
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.reserved ? 30_000 : false),
    refetchIntervalInBackground: false,
  });
}
