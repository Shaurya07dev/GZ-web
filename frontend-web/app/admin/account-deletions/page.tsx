import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { AccountDeletionsView } from "@/features/admin/account-deletions/account-deletions-view";

export const metadata = {
  title: "Account Deletions | GalleryZone Admin",
};

export default function AdminAccountDeletionsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Account Deletions"
        description="Pending self-service deletion requests. Approving scrubs the user's PII (name, email, phone) and revokes their sessions. Transactions are retained for 8 years per DPDP Act 2023 / IT Act section 194-O."
      />
      <AccountDeletionsView />
    </div>
  );
}
