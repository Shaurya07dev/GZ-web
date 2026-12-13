import { GuideLauncher } from "@/components/shared/guide-launcher";
import { OrdersTable } from "@/features/dashboard/orders-table";
import { GUIDES } from "@/lib/guides";

export const metadata = {
  title: "Orders | GalleryZone Artist Dashboard",
};

export default function ArtistOrdersPage() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold text-foreground">
          Orders
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Confirm each sale, then mark it ready to ship once it is packed. That books the courier.
        </p>
      </div>

      <GuideLauncher guide={GUIDES.orderFulfilment} />

      <OrdersTable />
    </div>
  );
}
