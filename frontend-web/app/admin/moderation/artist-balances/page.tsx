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
        description="Every user with money owed in the escrow ledger. Push payouts directly without waiting for the user to file a request."
      />
      <PayableBalancesTable />
    </div>
  );
}
