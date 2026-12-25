import { useQuery } from "@tanstack/react-query";
import { artistService } from "@/services/artworkService";

export const artistDirectoryQuery = { queryKey: ["artists", "directory"], queryFn: () => artistService.list(), staleTime: 60_000 };

export function useArtistDirectory() {
  return useQuery(artistDirectoryQuery);
}
