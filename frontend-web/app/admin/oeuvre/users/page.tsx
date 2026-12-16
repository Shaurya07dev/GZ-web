"use client";

import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { useAdminOeuvreUsers } from "@/hooks/useAdminOeuvre";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { Users } from "lucide-react";
import type { AdminOeuvreUser } from "@/services/adminOeuvreService";

export default function AdminOeuvreUsersPage() {
  const { data, isPending } = useAdminOeuvreUsers();
  const rows = data?.users ?? [];

  const columns: AdminDataTableColumn<AdminOeuvreUser>[] = [
    {
      key: "name",
      header: "Name",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{row.displayName}</p>
          <p className="truncate text-xs text-muted-foreground">{row.email}</p>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.displayName,
    },
    {
      key: "primaryRole",
      header: "Primary role",
      render: (row) => (
        <span className="text-xs text-muted-foreground capitalize">{row.primaryRole}</span>
      ),
      sortable: true,
      sortValue: (row) => row.primaryRole,
    },
    {
      key: "artworkCount",
      header: "Pieces",
      render: (row) => (
        <span className="text-sm tabular-nums text-foreground">{row.artworkCount}</span>
      ),
      sortable: true,
      sortValue: (row) => row.artworkCount,
    },
    {
      key: "nfc",
      header: "NFC-linked",
      render: (row) => (
        <span className="text-sm tabular-nums text-foreground">{row.nfcLinkedCount}</span>
      ),
      sortable: true,
      sortValue: (row) => row.nfcLinkedCount,
    },
    {
      key: "pendingTransfers",
      header: "Pending out",
      render: (row) => (
        <span className="text-sm tabular-nums text-foreground">{row.pendingOutgoingTransfers}</span>
      ),
      sortable: true,
      sortValue: (row) => row.pendingOutgoingTransfers,
    },
    {
      key: "createdAt",
      header: "Joined",
      render: (row) => (
        <span className="text-xs text-muted-foreground">{formatDate(row.createdAt)}</span>
      ),
      sortable: true,
      sortValue: (row) => -new Date(row.createdAt).getTime(),
    },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Oeuvre users"
        description="Every account that's opted into Oeuvre self-custody."
      />
      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.userId}
        searchPlaceholder="Search by name or email"
        searchValue={(r) => `${r.displayName} ${r.email}`}
        emptyTitle="No Oeuvre users yet"
        emptyDescription="Users appear here the first time they opt in on galleryzone.art."
        emptyIcon={Users}
      />
    </div>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
