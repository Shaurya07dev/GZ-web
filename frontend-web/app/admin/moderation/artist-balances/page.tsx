import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { PayableBalancesTable } from "@/features/admin/moderation/payable-balances-table";

export const metadata = {
  title: "Artist balances | GalleryZone Admin",
};

export default function AdminArtistBalancesPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Artist balances"
        description="Only artists whose orders have been delivered appear here. Transfer the money from your bank, then mark it as paid — the ledger updates automatically and the artist gets a confirmation email. Undelivered sales stay held until the buyer receives the piece."
      />
      <PayableBalancesTable />
    </div>
  );
}
