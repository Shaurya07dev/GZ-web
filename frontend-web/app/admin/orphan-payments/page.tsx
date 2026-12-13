import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { OrphanPaymentsView } from "@/features/admin/orphan-payments/orphan-payments-view";

export const metadata = {
  title: "Orphan Payments | GalleryZone Admin",
};

export default function AdminOrphanPaymentsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Orphan Payments"
        description="Razorpay captures that arrived AFTER the order was cancelled -- the buyer closed the sheet while UPI was still authorizing. Each row is money sitting in Razorpay with nothing matched to it. Refund via the Razorpay dashboard, or reinstate if the piece is still available."
      />
      <OrphanPaymentsView />
    </div>
  );
}
