"use client";

import { useState } from "react";
import { Banknote, Check, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import {
  AdminStatusBadge,
  adminStatusLabel,
} from "@/features/admin/admin-status-badge";
import { RejectReasonDialog } from "@/features/admin/reject-reason-dialog";
import {
  QueueViewSwitch,
  ReviewedBy,
  type QueueView,
} from "@/features/admin/moderation/queue-view";
import {
  useAdminWithdrawals,
  useApproveWithdrawalMutation,
  useRejectWithdrawalMutation,
} from "@/hooks/useAdminModeration";
import { formatINR } from "@/lib/utils";
import type { WithdrawalRequest, WithdrawalStatus } from "@/types/admin";

const REJECT_PRESETS = [
  "Bank account could not be verified",
  "Amount exceeds the Oeuvre royalty balance",
  "Duplicate — paid in a different transfer",
  "Resale transaction is being investigated",
];

const STATUSES: WithdrawalStatus[] = [
  "pending",
  "completed",
  "rejected",
  "failed",
];

function waitingDays(row: WithdrawalRequest): number {
  return Math.max(
    0,
    Math.round(
      (Date.now() - new Date(row.requestedAt).getTime()) / 86_400_000,
    ),
  );
}

// Oeuvre resale-royalty payouts. The data source is the shared
// /v1/admin/withdrawals endpoint (admin server reads the row's own
// accountType to route approve/reject to the right ledger postings),
// filtered to oeuvre_artist_payable so the marketplace artist payouts
// stay on their own page.
export default function AdminOeuvreWithdrawalsPage() {
  const { data: withdrawals, isPending } = useAdminWithdrawals();
  const approve = useApproveWithdrawalMutation();
  const reject = useRejectWithdrawalMutation();
  const [active, setActive] = useState<WithdrawalRequest | null>(null);
  const [rejectRow, setRejectRow] = useState<WithdrawalRequest | null>(null);
  const [view, setView] = useState<QueueView>("waiting");

  const rows = (withdrawals ?? [])
    .filter((w) => w.accountType === "oeuvre_artist_payable")
    .filter((w) => (w.status === "pending") === (view === "waiting"));

  const columns: AdminDataTableColumn<WithdrawalRequest>[] = [
    {
      key: "user",
      header: "Requested by",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">
            {row.userName}
          </p>
          <p className="text-xs capitalize text-muted-foreground">
            {row.userRole}
          </p>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.userName,
    },
    {
      key: "amount",
      header: "Amount",
      render: (row) => (
        <span className="text-sm font-medium tabular-nums text-foreground">
          {formatINR(row.amount)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.amount,
    },
    {
      key: "balance",
      header: "Royalty balance",
      render: (row) => {
        const insufficient = row.amount > row.walletBalance;
        return (
          <span
            className={
              insufficient
                ? "text-sm font-medium tabular-nums text-destructive"
                : "text-sm tabular-nums text-muted-foreground"
            }
          >
            {formatINR(row.walletBalance)}
          </span>
        );
      },
      sortable: true,
      sortValue: (row) => row.walletBalance,
    },
    {
      key: "bank",
      header: "Bank",
      render: (row) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {row.bankAccountMasked}
        </span>
      ),
    },
    {
      key: "requested",
      header: "Requested",
      render: (row) => (
        <div className="text-xs text-muted-foreground">
          <p>{formatDate(row.requestedAt)}</p>
          {row.status === "pending" && (
            <p className="mt-0.5 text-[10px]">
              {waitingDays(row)}d waiting
            </p>
          )}
        </div>
      ),
      sortable: true,
      sortValue: (row) => -new Date(row.requestedAt).getTime(),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <AdminStatusBadge status={row.status} size="sm" />,
      sortable: true,
      sortValue: (row) => row.status,
    },
    {
      key: "actions",
      header: "",
      render: (row) =>
        row.status === "pending" ? (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => {
                if (row.amount > row.walletBalance) {
                  toast.error(
                    `Balance ${formatINR(row.walletBalance)} is below the requested ${formatINR(row.amount)}.`,
                  );
                  return;
                }
                approve.mutate(row.id, {
                  onSuccess: () => toast.success("Payout approved"),
                  onError: (err) =>
                    toast.error(err instanceof Error ? err.message : "Could not approve"),
                });
              }}
              disabled={approve.isPending}
            >
              <Check className="size-3" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => setRejectRow(row)}
            >
              <X className="size-3" />
            </Button>
          </div>
        ) : (
          <ReviewedBy
            name={row.processedByName}
            decision={row.status}
            at={row.processedAt}
          />
        ),
    },
  ];

  const totalOwed = (withdrawals ?? [])
    .filter((w) => w.accountType === "oeuvre_artist_payable" && w.status === "pending")
    .reduce((sum, w) => sum + w.amount, 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Oeuvre payouts"
        description="2% artist royalties on Oeuvre resales. Approving posts the ledger discharge immediately — do the actual Razorpay / NEFT transfer out-of-band and reconcile against /admin/oeuvre/settlements. Rejecting tells the user and leaves the money in their Oeuvre earnings."
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SummaryCard
          label="Pending Oeuvre payouts"
          value={formatINR(totalOwed)}
          hint={`${rows.filter((r) => r.status === "pending").length} waiting`}
          highlight
        />
        <SummaryCard
          label="Minimum payout"
          value="₹1,000"
          hint="Per platform rules — same as the .in artist minimum"
        />
      </div>

      <QueueViewSwitch value={view} onChange={setView} />

      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.id}
        onRowClick={(r) => setActive(r)}
        getRowLabel={(r) => `Open payout request from ${r.userName}`}
        searchPlaceholder="Search by user or bank"
        searchValue={(r) => `${r.userName} ${r.bankAccountMasked}`}
        filters={[
          {
            key: "status",
            label: "Status",
            options: STATUSES.map((s) => ({
              value: s,
              label: adminStatusLabel(s),
            })),
            matches: (row, value) => row.status === value,
          },
        ]}
        emptyTitle={view === "waiting" ? "No Oeuvre payouts waiting" : "No reviewed Oeuvre payouts"}
        emptyDescription="Requests appear here as soon as Oeuvre users file them from /oeuvre/earnings."
        emptyIcon={Banknote}
      />

      {active && (
        <Dialog open onOpenChange={(open) => !open && setActive(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{active.userName}</DialogTitle>
            </DialogHeader>
            <dl className="space-y-2.5 text-sm">
              <Row label="Amount requested" value={formatINR(active.amount)} />
              <Row
                label="Royalty balance"
                value={formatINR(active.walletBalance)}
                tone={active.amount > active.walletBalance ? "danger" : undefined}
              />
              <Row label="Bank account" value={active.bankAccountMasked} />
              <Row label="Requested" value={formatDate(active.requestedAt)} />
              {active.processedAt && (
                <Row label="Decided" value={formatDate(active.processedAt)} />
              )}
              {active.processedByName && (
                <Row label="Decided by" value={active.processedByName} />
              )}
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2.5">
                <dt className="text-sm text-muted-foreground">Status</dt>
                <AdminStatusBadge status={active.status} size="sm" />
              </div>
            </dl>
            {active.amount > active.walletBalance && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
                <TriangleAlert className="mt-0.5 size-3.5" />
                This request is above the artist's current royalty balance. Reject
                it or wait until the balance catches up before approving.
              </p>
            )}
          </DialogContent>
        </Dialog>
      )}

      {rejectRow && (
        <RejectReasonDialog
          open
          onOpenChange={(open) => !open && setRejectRow(null)}
          title={`Reject payout to ${rejectRow.userName}`}
          description="The user gets an email with the reason and the amount remains in their Oeuvre earnings. They can request again."
          label="Reason"
          placeholder="Why is this payout being rejected?"
          confirmLabel="Reject payout"
          presets={REJECT_PRESETS}
          isPending={reject.isPending}
          onSubmit={(reason) =>
            reject.mutate(
              { withdrawalId: rejectRow.id, reason },
              {
                onSuccess: () => {
                  toast.success("Payout rejected");
                  setRejectRow(null);
                },
                onError: (err) =>
                  toast.error(err instanceof Error ? err.message : "Could not reject"),
              },
            )
          }
        />
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  highlight,
}: {
  label: string;
  value: string;
  hint: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={
        "rounded-lg border border-border p-4 " +
        (highlight ? "bg-gold/5" : "bg-background")
      }
    >
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-foreground">
        {value}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "danger";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={
          tone === "danger"
            ? "text-sm font-medium tabular-nums text-destructive"
            : "text-sm tabular-nums text-foreground"
        }
      >
        {value}
      </dd>
    </div>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
