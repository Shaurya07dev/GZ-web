"use client";

import { useCurrentUser } from "@/hooks/useCurrentUser";

import { useState } from "react";
import { QueueViewSwitch, ReviewedBy, type QueueView } from "./queue-view";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote, Check, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  useAdminWithdrawals,
  useApproveWithdrawalMutation,
  useRejectWithdrawalMutation,
} from "@/hooks/useAdminModeration";
import { useAdminAuditStore } from "@/store/useAdminAuditStore";
import { useAdminSettings } from "@/hooks/useAdminSystem";
import { formatINR } from "@/lib/utils";
import type { WithdrawalRequest, WithdrawalStatus } from "@/types/admin";

const REJECT_PRESETS = [
  "Bank details could not be verified",
  "KYC not complete for this account",
  "Amount exceeds the escrow balance",
  "Duplicate — paid in a different transfer",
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
      (Date.now() - new Date(row.requestedAt).getTime()) /
        86_400_000,
    ),
  );
}

export function WithdrawalQueueTable() {
  const minWithdrawal = useAdminSettings().data?.minWithdrawalAmount ?? 1000;
  const { data: withdrawals, isPending } = useAdminWithdrawals();
  const [active, setActive] = useState<WithdrawalRequest | null>(null);
  const [view, setView] = useState<QueueView>("waiting");
  // Oeuvre resale-royalty payouts live on their own admin page
  // (/admin/oeuvre/withdrawals) so this marketplace view only shows
  // the .in artist/aggregator payouts. Filter by accountType so a
  // stray Oeuvre row never shows here with a marketplace label.
  const rows = (withdrawals ?? [])
    .filter((w) => w.accountType !== "oeuvre_artist_payable")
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
      header: "Escrow balance",
      render: (row) => {
        const insufficient = row.amount > row.walletBalance;
        return (
          <span
            className={`text-sm tabular-nums ${insufficient ? "font-medium text-destructive" : "text-muted-foreground"}`}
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
      key: "status",
      header: "Status",
      render: (row) => <AdminStatusBadge status={row.status} size="sm" />,
      sortable: true,
      sortValue: (row) => row.status,
    },
    {
      key: "waiting",
      header: "Requested",
      render: (row) => {
        const days = waitingDays(row);
        return (
          <span className="text-sm tabular-nums text-muted-foreground">
            {days === 0 ? "Today" : `${days}d ago`}
          </span>
        );
      },
      sortable: true,
      sortValue: (row) => waitingDays(row),
    },
    {
      key: "reviewedBy",
      header: "Reviewed by",
      render: (row) => <ReviewedBy name={row.processedByName} decision={row.status === "completed" ? "approved" : row.status} at={row.processedAt} />,
      sortable: true,
      sortValue: (row) => row.processedAt ?? "",
    },
    {
      key: "action",
      header: "",
      render: (row) =>
        row.status === "pending" ? (
          <Button size="sm" variant="outline" onClick={() => setActive(row)}>
            Review
          </Button>
        ) : null,
      className: "text-right",
    },
  ];

  return (
    <>
      <QueueViewSwitch value={view} onChange={setView} />
      <AdminDataTable
        rows={rows}
        columns={view === "reviewed" ? columns : columns.filter((column) => column.key !== "reviewedBy")}
        isLoading={isPending}
        getRowKey={(row) => row.id}
        onRowClick={(row) => row.status === "pending" && setActive(row)}
        searchPlaceholder="Search by name"
        searchValue={(row) => row.userName}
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
        emptyTitle={view === "waiting" ? "No withdrawals waiting" : "No withdrawals reviewed yet"}
        emptyDescription={view === "waiting" ? "Every payout request has been handled." : "Payouts you approve or reject will be listed here."}
        emptyIcon={Banknote}
      />

      <WithdrawalReviewDialog
        request={active}
        onClose={() => setActive(null)}
      />
    </>
  );
}

function WithdrawalReviewDialog({
  request,
  onClose,
}: {
  request: WithdrawalRequest | null;
  onClose: () => void;
}) {
  const minWithdrawal = useAdminSettings().data?.minWithdrawalAmount ?? 1000;
  const adminName = useCurrentUser().data?.name ?? "Admin";
  const queryClient = useQueryClient();
  const appendAudit = useAdminAuditStore((s) => s.append);
  const approveMutation = useApproveWithdrawalMutation();
  const rejectMutation = useRejectWithdrawalMutation();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reference, setReference] = useState("");

  const isBusy = approveMutation.isPending || rejectMutation.isPending;
  const insufficient = request ? request.amount > request.walletBalance : false;
  const belowMinimum = request
    ? request.amount < minWithdrawal
    : false;

  function patchStatus(id: string, status: WithdrawalStatus) {
    queryClient.setQueryData<WithdrawalRequest[]>(
      ["admin-withdrawals"],
      (prev) =>
        (prev ?? []).map((w) =>
          w.id === id
            ? { ...w, status, processedAt: new Date().toISOString() }
            : w,
        ),
    );
  }

  async function handleApprove() {
    if (!request) return;
    const ref = reference.trim();
    if (!ref) {
      toast.error("Add the bank reference number before marking paid.");
      return;
    }
    try {
      await approveMutation.mutateAsync(request.id);
      patchStatus(request.id, "completed");
      appendAudit({
        adminName: adminName,
        action: "payout.marked_paid",
        entityType: "payout",
        entityId: request.id,
        entityLabel: `${request.userName} · ${formatINR(request.amount)} · ref ${ref}`,
      });
      toast.success("Payout marked paid", {
        description: `${formatINR(request.amount)} transferred to ${request.userName}, reference ${ref}.`,
      });
      setReference("");
      onClose();
    } catch {
      toast.error("Could not mark the payout paid. Try again.");
    }
  }

  async function handleReject(reason: string) {
    if (!request) return;
    try {
      await rejectMutation.mutateAsync({ withdrawalId: request.id, reason });
      patchStatus(request.id, "rejected");
      appendAudit({
        adminName: adminName,
        action: "withdrawal.rejected",
        entityType: "withdrawal",
        entityId: request.id,
        entityLabel: `${request.userName} · ${formatINR(request.amount)}`,
        detail: reason,
      });
      setRejectOpen(false);
      toast.success("Withdrawal rejected", {
        description: "The request is closed and no money moves.",
      });
      onClose();
    } catch {
      toast.error("Could not reject withdrawal. Try again.");
    }
  }

  return (
    <>
      <Dialog
        open={Boolean(request) && !rejectOpen}
        onOpenChange={(open) => !open && onClose()}
      >
        <DialogContent className="max-w-lg">
          {request ? (
            <>
              <DialogHeader>
                <DialogTitle>Payout to artist / aggregator</DialogTitle>
              </DialogHeader>

              <div className="rounded-lg border border-border bg-muted/40 p-4">
                <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
                  Amount requested
                </p>
                <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-foreground">
                  {formatINR(request.amount)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Available balance {formatINR(request.walletBalance)}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-border py-4">
                <Field label="Requested by" value={request.userName} />
                <Field
                  label="Role"
                  value={request.userRole}
                  className="capitalize"
                />
                <Field
                  label="Bank account"
                  value={request.bankAccountMasked}
                  mono
                />
                <Field
                  label="Minimum payout"
                  value={formatINR(minWithdrawal)}
                />
              </dl>

              {insufficient ? (
                <p className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/[0.06] p-3 text-xs text-foreground">
                  <TriangleAlert className="mt-px size-3.5 shrink-0 text-destructive" />
                  Payout exceeds the escrow balance for this user. Mark it paid
                  only if you are transferring from a different account on
                  purpose.
                </p>
              ) : null}

              {belowMinimum ? (
                <p className="flex items-start gap-2 rounded-md border border-gold/40 bg-gold/[0.06] p-3 text-xs text-muted-foreground">
                  <TriangleAlert className="mt-px size-3.5 shrink-0 text-gold-bright" />
                  Below the platform minimum payout.
                </p>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="payoutRef" className="text-xs font-medium text-foreground">
                  Bank reference number
                </label>
                <input
                  id="payoutRef"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="RZPYabc123 / NEFT ref / UTR"
                  disabled={isBusy}
                  className="h-10 rounded-md border border-input bg-transparent px-3 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <p className="text-xs text-muted-foreground">
                  Required — appears in the artist&rsquo;s transaction history so they can match the payout to their bank statement.
                </p>
              </div>

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <Button
                  onClick={handleApprove}
                  disabled={isBusy || !reference.trim()}
                  className="flex-1"
                >
                  <Check className="size-4" />
                  {approveMutation.isPending ? "Marking paid…" : "Mark paid"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setRejectOpen(true)}
                  disabled={isBusy}
                  className="flex-1"
                >
                  <X className="size-4" />
                  Reject
                </Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <RejectReasonDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject this withdrawal?"
        description="The requester sees this reason. No money moves."
        presets={REJECT_PRESETS}
        isPending={rejectMutation.isPending}
        onSubmit={handleReject}
      />
    </>
  );
}

function Field({
  label,
  value,
  className,
  mono = false,
}: {
  label: string;
  value: string;
  className?: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`truncate text-sm text-foreground ${mono ? "font-mono tabular-nums" : ""} ${className ?? ""}`}
      >
        {value}
      </dd>
    </div>
  );
}
