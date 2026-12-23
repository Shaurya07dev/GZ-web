import type { Metadata } from "next";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Prefetched } from "@/components/providers/prefetched";
import { affiliateProductsQuery } from "@/hooks/useAffiliateProducts";
import { SuppliesShelf } from "@/features/art-supplies/supplies-shelf";

export const metadata: Metadata = {
  title: "Art Supplies for Working Artists | GalleryZone",
  description:
    "Brushes, paints, canvases and tools recommended by GalleryZone for working artists, available on Amazon.",
};

export const revalidate = 300;

export default function ArtSuppliesPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        <Prefetched queries={[affiliateProductsQuery]}>
          <SuppliesShelf />
        </Prefetched>
      </main>
      <SiteFooter />
    </>
  );
}
