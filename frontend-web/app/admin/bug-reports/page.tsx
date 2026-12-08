import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { BugReportsView } from "@/features/admin/bug-reports/bug-reports-view";

export const metadata = {
  title: "Bug Reports | GalleryZone Admin",
};

export default function AdminBugReportsPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Bug Reports"
        description="Everything filed through the pre-launch Report-an-issue button in the header. Filter by category to triage."
      />
      <BugReportsView />
    </div>
  );
}
