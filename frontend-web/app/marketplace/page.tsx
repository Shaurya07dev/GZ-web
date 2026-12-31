import type { Metadata } from "next";
import { Prefetched } from "@/components/providers/prefetched";
import { MarketplaceView } from "@/features/marketplace/marketplace-view";
import { artworksQuery, marketplaceOverviewQuery } from "@/hooks/useArtworks";

export const metadata: Metadata = {
  title: "Buy Original Art Online | GalleryZone",
  description:
    "Paintings and original artwork from verified Indian artists, each with a certificate of authenticity and a digital passport.",
};

// The browser refetches anything older than a minute, so shoppers still see live stock.
export const revalidate = 300;

export default function MarketplacePage() {
  return (
    <Prefetched queries={[marketplaceOverviewQuery, artworksQuery({ sortBy: "newest" })]}>
      <MarketplaceView />
    </Prefetched>
  );
}
