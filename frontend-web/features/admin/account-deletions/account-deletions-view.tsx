"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, UserMinus, X } from "lucide-react";
import { AdminDataTable, type AdminDataTableColumn } from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import {
  useAdminAccountDeletions,
  useApproveAccountDeletionMutation,
  useRejectAccountDeletionMutation,
} from "@/hooks/useAccountDeletion";
import type { AccountDeletionRequest } from "@/services/accountDeletionService";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const ROLE_LABEL: Record<string, string> = {
  customer: "Customer",
  artist: "Artist",
  aggregator: "Aggregator",
  admin: "Admin",
};

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "border-transparent bg-gold text-[#171310]" : "border-border text-foreground/80 hover:border-gold/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function AccountDeletionsView() {
  const [filter, setFilter] = useState<"pending" | "decided" | null>("pending");
  const { data, isPending, isError, refetch } = useAdminAccountDeletions();
  const approve = useApproveAccountDeletionMutation();
  const reject = useRejectAccountDeletionMutation();

  const all = data?.requests ?? [];
  const rows =
    filter === "pending"
      ? all.filter((r) => r.status === "pending")
      : filter === "decided"
        ? all.filter((r) => r.status !== "pending")
        : all;

  const pendingCount = all.filter((r) => r.status === "pending").length;

  function handleApprove(row: AccountDeletionRequest) {
    if (!confirm(`Approve deletion for ${row.userEmail}? This scrubs their PII and ends their session. Transactions are retained.`)) return;
    approve.mutate(
      { userId: row.userId, note: null },
      {
        onSuccess: () => toast.success("Account deleted. Confirmation email sent."),
        onError: (e) => toast.error(e.message || "Could not approve"),
      },
    );
  }

  function handleReject(row: AccountDeletionRequest) {
    const note = window.prompt("Optional note for the audit log");
    reject.mutate(
      { userId: row.userId, note: note ?? null },
      {
        onSuccess: () => toast.success("Request rejected"),
        onError: (e) => toast.error(e.message || "Could not reject"),
      },
    );
  }

  const columns: AdminDataTableColumn<AccountDeletionRequest>[] = [
    {
      key: "requestedAt",
      header: "Requested",
      render: (row) => <span className="text-sm whitespace-nowrap text-muted-foreground">{dateTime.format(new Date(row.requestedAt))}</span>,
      sortable: true,
      sortValue: (row) => row.requestedAt,
    },
    {
      key: "user",
      header: "User",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{row.userName}</p>
          <a href={`mailto:${row.userEmail}`} className="truncate text-xs text-gold-bright hover:underline">
            {row.userEmail}
          </a>
          <p className="text-xs text-muted-foreground">{ROLE_LABEL[row.userRole] ?? row.userRole}</p>
        </div>
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => <p className="max-w-lg text-sm whitespace-pre-line text-foreground">{row.reason || "—"}</p>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <div className="min-w-0">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
              row.status === "pending" && "border border-amber-400/40 bg-amber-400/10 text-amber-300",
              row.status === "approved" && "border border-red-500/40 bg-red-500/10 text-red-300",
              row.status === "rejected" && "border border-muted bg-muted text-muted-foreground",
            )}
          >
            {row.status}
          </span>
          {row.decisionNote && <p className="mt-1 text-xs text-muted-foreground">{row.decisionNote}</p>}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) =>
        row.status === "pending" ? (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="destructive" disabled={approve.isPending} onClick={() => handleApprove(row)}>
              <Check className="size-3.5" /> Approve
            </Button>
            <Button size="sm" variant="outline" disabled={reject.isPending} onClick={() => handleReject(row)}>
              <X className="size-3.5" /> Reject
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        <Chip active={filter === "pending"} onClick={() => setFilter("pending")}>
          Pending {pendingCount > 0 && <span className="text-xs tabular-nums">{pendingCount}</span>}
        </Chip>
        <Chip active={filter === "decided"} onClick={() => setFilter("decided")}>
          Decided
        </Chip>
        <Chip active={filter === null} onClick={() => setFilter(null)}>
          Everything
        </Chip>
      </div>

      {isError ? (
        <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
          Couldn&apos;t load the queue.{" "}
          <button type="button" onClick={() => refetch()} className="text-gold-bright hover:underline">
            Try again
          </button>
        </div>
      ) : (
        <AdminDataTable
          columns={columns}
          rows={rows}
          getRowKey={(row) => `${row.userId}-${row.requestedAt}`}
          isLoading={isPending}
          searchPlaceholder="Search name, email or reason"
          searchValue={(row) => `${row.userName} ${row.userEmail} ${row.reason}`}
          emptyIcon={UserMinus}
          emptyTitle={filter === "pending" ? "Nothing waiting" : "No requests here"}
          emptyDescription="Account deletion requests from the per-role settings pages appear here as they arrive."
        />
      )}
    </div>
  );
}
