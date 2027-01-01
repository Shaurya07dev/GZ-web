"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Banknote, Send, TriangleAlert, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import {
  useAdminPayableBalances,
  usePushPayoutMutation,
} from "@/hooks/useAdminModeration";
import { formatINR } from "@/lib/utils";
import type { PayableAccountType, PayableBalance } from "@/services/adminApi";

// Why this page exists: the 18 Oct 2026 owner decision was "artists
// don't request payouts, admin pushes them." The request button was
// hidden from the artist's wallet-overview.tsx accordingly. But the
// admin-side page that should have let admin SEE positive balances and
// push payouts against them was never built — so the
// /admin/moderation/withdrawals queue was always empty for marketplace
// artists and money sat in escrow forever. Client flagged this on
// 31 Dec 2026: an artist had ₹100 owed and admin couldn't see it.
//
// This table reads the raw ledger (see listPositivePayableBalances in
// backend/packages/db/src/wallets.ts), not the withdrawalRequests
// collection — so every owed rupee shows up regardless of whether the
// user asked for it.

const ACCOUNT_LABELS: Record<PayableAccountType, string> = {
  artist_payable: "Artist (marketplace)",
  aggregator_payable: "Aggregator",
  oeuvre_artist_payable: "Oeuvre artist royalty",
};

const ACCOUNT_ORDER: PayableAccountType[] = [
  "artist_payable",
  "aggregator_payable",
  "oeuvre_artist_payable",
];

export function PayableBalancesTable() {
  const [accountType, setAccountType] =
    useState<PayableAccountType>("artist_payable");
  const { data: balances, isPending } = useAdminPayableBalances(accountType);
  const [active, setActive] = useState<PayableBalance | null>(null);

  const columns: AdminDataTableColumn<PayableBalance>[] = [
    {
      key: "user",
      header: "Owed to",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">
            {row.userName}
          </p>
          <p className="truncate text-xs text-muted-foreground capitalize">
            {row.userRole}
          </p>
        </div>
      ),
      sortable: true,
      sortValue: (row) => row.userName,
    },
    {
      key: "balance",
      header: "Total owed",
      render: (row) => (
        <span className="text-sm font-medium tabular-nums text-foreground">
          {formatINR(row.balanceRupees)}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.balanceRupees,
    },
    {
      key: "available",
      header: "Available to push",
      render: (row) => {
        // When the user also has a pending self-request in flight, the
        // admin can't push the FULL balance — the request has already
        // earmarked some of it. Show the net available so admin doesn't
        // type an amount that'll bounce at the balance check.
        if (row.availableRupees === row.balanceRupees) {
          return (
            <span className="text-sm tabular-nums text-foreground">
              {formatINR(row.availableRupees)}
            </span>
          );
        }
        return (
          <div>
            <p className="text-sm font-medium tabular-nums text-foreground">
              {formatINR(row.availableRupees)}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatINR(row.pendingRequestedRupees)} pending request
            </p>
          </div>
        );
      },
      sortable: true,
      sortValue: (row) => row.availableRupees,
    },
    {
      key: "bank",
      header: "Bank on file",
      render: (row) =>
        row.hasBankOnFile ? (
          <span className="text-sm text-foreground">
            {row.bankAccountMasked ?? "Yes"}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-sm text-destructive">
            <TriangleAlert className="size-3.5" />
            Missing
          </span>
        ),
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {ACCOUNT_ORDER.map((key) => (
          <Button
            key={key}
            variant={accountType === key ? "default" : "outline"}
            size="sm"
            onClick={() => setAccountType(key)}
          >
            {ACCOUNT_LABELS[key]}
          </Button>
        ))}
      </div>

      <AdminDataTable
        rows={balances ?? []}
        columns={columns}
        isLoading={isPending}
        getRowKey={(row) => row.userId}
        onRowClick={(row) => setActive(row)}
        getRowLabel={(row) => `Push payout to ${row.userName}`}
        searchPlaceholder="Search by name"
        searchValue={(row) => row.userName}
        emptyTitle="Nothing owed right now"
        emptyDescription="When a sale settles, the artist's payout will show here — push it once the bank transfer is done."
        emptyIcon={Wallet}
      />

      <PushPayoutDialog
        row={active}
        accountType={accountType}
        onClose={() => setActive(null)}
      />
    </>
  );
}

function PushPayoutDialog({
  row,
  accountType,
  onClose,
}: {
  row: PayableBalance | null;
  accountType: PayableAccountType;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const push = usePushPayoutMutation();

  // Default to the full available every time the dialog opens — most
  // of the time admin is clearing the whole balance, not a partial.
  const open = row !== null;
  const available = row?.availableRupees ?? 0;

  function handleOpenChange(next: boolean) {
    if (!next) {
      setAmount("");
      setReference("");
      onClose();
    }
  }

  async function handlePush() {
    if (!row) return;
    const amountRupees = Number(amount);
    if (!Number.isFinite(amountRupees) || amountRupees <= 0) {
      toast.error("Enter an amount greater than zero");
      return;
    }
    if (amountRupees > available) {
      toast.error(
        `Amount exceeds available (${formatINR(available)}). Reduce and try again.`,
      );
      return;
    }
    if (!row.hasBankOnFile && !confirm("This user has no bank account on file. Push payout anyway (you'll need to record the reference after you transfer it)?")) {
      return;
    }
    try {
      await push.mutateAsync({
        userId: row.userId,
        accountType,
        amountRupees,
        reference: reference.trim() || undefined,
      });
      toast.success(`Payout of ${formatINR(amountRupees)} pushed to ${row.userName}`);
      handleOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Push failed";
      toast.error(message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="size-4" />
            Push payout
          </DialogTitle>
        </DialogHeader>

        {row && (
          <div className="space-y-4">
            <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium text-foreground">{row.userName}</p>
              <p className="text-xs text-muted-foreground capitalize">
                {row.userRole} · {ACCOUNT_LABELS[accountType]}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Available to push:{" "}
                <span className="font-medium tabular-nums text-foreground">
                  {formatINR(available)}
                </span>
              </p>
              {row.hasBankOnFile ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Bank: {row.bankAccountMasked}
                </p>
              ) : (
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-destructive">
                  <TriangleAlert className="size-3" />
                  No bank account on file yet
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">
                Amount (₹)
              </label>
              <Input
                type="number"
                inputMode="decimal"
                placeholder={String(available)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">
                NEFT / IMPS / UTR reference (optional)
              </label>
              <Input
                placeholder="e.g. N2626312345678"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Reference from the bank transfer you just did. Can be left
                blank and recorded later.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button
                onClick={handlePush}
                disabled={push.isPending || !amount}
              >
                <Banknote className="mr-2 size-4" />
                Push {amount ? formatINR(Number(amount) || 0) : "payout"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
