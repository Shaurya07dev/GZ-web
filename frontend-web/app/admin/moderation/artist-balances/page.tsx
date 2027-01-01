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
        description="Every user with money owed. Transfer the amount from your bank, then mark it as paid here — the ledger updates automatically and the artist gets a confirmation email."
      />
      <PayableBalancesTable />
    </div>
  );
}
