"use client";

import { useState } from "react";
import { Banknote, Check, RotateCw, TriangleAlert, X } from "lucide-react";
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
  useRetryWithdrawalMutation,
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
  "processing",
  "completed",
  "rejected",
  "failed",
];

/** Processing payouts that haven't moved in this long are flagged for
 *  the admin — usually a webhook got dropped and RazorpayX has already
 *  settled. */
const STALE_PROCESSING_HOURS = 6;

function waitingDays(row: WithdrawalRequest): number {
  return Math.max(
    0,
    Math.round(
      (Date.now() - new Date(row.requestedAt).getTime()) / 86_400_000,
    ),
  );
}

function isStaleProcessing(row: WithdrawalRequest): boolean {
  if (row.status !== "processing") return false;
  const since = row.providerStatusUpdatedAt ?? row.processedAt ?? row.requestedAt;
  const hoursSince = (Date.now() - new Date(since).getTime()) / 3_600_000;
  return hoursSince >= STALE_PROCESSING_HOURS;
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
  const retry = useRetryWithdrawalMutation();
  const [active, setActive] = useState<WithdrawalRequest | null>(null);
  const [rejectRow, setRejectRow] = useState<WithdrawalRequest | null>(null);
  const [view, setView] = useState<QueueView>("waiting");

  // "Waiting" = anything the admin can still act on (pending or
  // processing). Processing rows show up here because the admin needs
  // visibility if RazorpayX has been sitting on a payout for hours
  // (webhook dropped, needs manual check).
  const rows = (withdrawals ?? [])
    .filter((w) => w.accountType === "oeuvre_artist_payable")
    .filter((w) => {
      const inFlight = w.status === "pending" || w.status === "processing";
      return (view === "waiting") === inFlight;
    });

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
      render: (row) => {
        if (row.status === "pending") {
          return (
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
                    onSuccess: (result) =>
                      toast.success(
                        result.status === "processing"
                          ? "Payout sent to RazorpayX — waiting for bank confirmation"
                          : "Payout approved",
                      ),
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
          );
        }
        if (row.status === "failed") {
          return (
            <div onClick={(e) => e.stopPropagation()}>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2"
                onClick={() =>
                  retry.mutate(row.id, {
                    onSuccess: () => toast.success("Moved back to pending — approve again to retry"),
                    onError: (err) =>
                      toast.error(err instanceof Error ? err.message : "Could not retry"),
                  })
                }
                disabled={retry.isPending}
              >
                <RotateCw className="size-3" />
                Retry
              </Button>
            </div>
          );
        }
        if (row.status === "processing" && isStaleProcessing(row)) {
          return (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-400">
              <TriangleAlert className="size-3" />
              Stale
            </span>
          );
        }
        return (
          <ReviewedBy
            name={row.processedByName}
            decision={row.status}
            at={row.processedAt}
          />
        );
      },
    },
  ];

  const inFlight = (withdrawals ?? []).filter(
    (w) =>
      w.accountType === "oeuvre_artist_payable" &&
      (w.status === "pending" || w.status === "processing"),
  );
  const totalOwed = inFlight.reduce((sum, w) => sum + w.amount, 0);
  const staleProcessing = inFlight.filter(
    (w) => w.status === "processing" && isStaleProcessing(w),
  ).length;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Oeuvre payouts"
        description="2% artist royalties on Oeuvre resales. Approving triggers an automated RazorpayX payout: the ledger discharges, RazorpayX sends the bank transfer, the webhook moves the row to Completed with the UTR. A failed payout reverses the ledger automatically — retry after fixing the fund account. Rejecting leaves the money in the artist's earnings."
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard
          label="In-flight Oeuvre payouts"
          value={formatINR(totalOwed)}
          hint={`${inFlight.length} waiting + processing`}
          highlight
        />
        <SummaryCard
          label="Minimum payout"
          value="₹1,000"
          hint="Platform rule — same as the .in artist minimum"
        />
        <SummaryCard
          label="Stale processing"
          value={String(staleProcessing)}
          hint={
            staleProcessing === 0
              ? "All automated payouts tracking normally"
              : "Check Razorpay dashboard — webhook may be dropped"
          }
          tone={staleProcessing > 0 ? "warning" : undefined}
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
              {active.providerPayoutId && (
                <Row
                  label="RazorpayX payout"
                  value={active.providerPayoutId}
                />
              )}
              {active.providerUtr && (
                <Row label="Bank UTR" value={active.providerUtr} />
              )}
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2.5">
                <dt className="text-sm text-muted-foreground">Status</dt>
                <AdminStatusBadge status={active.status} size="sm" />
              </div>
            </dl>
            {active.providerFailureReason && (
              <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <strong>RazorpayX reason:</strong> {active.providerFailureReason}
              </p>
            )}
            {active.status === "processing" && isStaleProcessing(active) && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5" />
                This payout has been &ldquo;processing&rdquo; for more than {STALE_PROCESSING_HOURS} hours. Check the Razorpay dashboard &mdash; if it&rsquo;s settled there, a webhook likely got dropped. You may need to mark this row completed manually (support ticket).
              </p>
            )}
            {active.amount > active.walletBalance && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
                <TriangleAlert className="mt-0.5 size-3.5" />
                This request is above the artist&rsquo;s current royalty balance. Reject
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
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  highlight?: boolean;
  tone?: "warning";
}) {
  return (
    <div
      className={
        "rounded-lg border p-4 " +
        (tone === "warning"
          ? "border-amber-400/40 bg-amber-400/10"
          : highlight
          ? "border-border bg-gold/5"
          : "border-border bg-background")
      }
    >
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={
          "mt-1 font-display text-2xl font-semibold tabular-nums " +
          (tone === "warning" ? "text-amber-400" : "text-foreground")
        }
      >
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
