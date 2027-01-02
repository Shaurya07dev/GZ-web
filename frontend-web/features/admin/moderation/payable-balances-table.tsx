"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Banknote, Check, Copy, Send, TriangleAlert, Wallet } from "lucide-react";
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
  useAdminPayableBalanceBankDetails,
  useAdminPayableBalanceTransactions,
  usePushPayoutMutation,
  useWriteOffPayableBalanceMutation,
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
  const { data: balances, isPending, error } = useAdminPayableBalances(accountType);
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
      header: "Amount to pay",
      render: (row) => {
        // "Amount to pay" = deliverable earnings minus any pending
        // self-requests. Owner directive 2 Jan 2027: only earnings
        // from delivered orders may be paid out. The user stays
        // visible in the list only because deliverableRupees > 0;
        // a held-until-delivery portion is called out underneath so
        // admin knows more is coming once fulfilment completes.
        const payable = Math.max(
          0,
          row.deliverableRupees - row.pendingRequestedRupees,
        );
        const heldUntilDelivery = Math.max(
          0,
          row.balanceRupees - row.deliverableRupees,
        );
        return (
          <div>
            <p className="text-sm font-medium tabular-nums text-foreground">
              {formatINR(payable)}
            </p>
            {heldUntilDelivery > 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                {formatINR(heldUntilDelivery)} held until delivery
              </p>
            )}
            {row.pendingRequestedRupees > 0 && (
              <p className="text-xs text-muted-foreground">
                {formatINR(row.pendingRequestedRupees)} pending request
              </p>
            )}
          </div>
        );
      },
      sortable: true,
      sortValue: (row) => row.deliverableRupees,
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

      {/* Explicit error banner. Without this, a 500 on the backend
          silently renders as "Nothing owed right now" — exactly the
          symptom the client flagged 1 Jan 2027, where balances
          existed in Firestore but the page showed empty.  */}
      {error && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <div>
            <p className="font-medium">Couldn&rsquo;t load balances</p>
            <p className="mt-0.5 text-[11px] opacity-90">
              {error instanceof Error ? error.message : "Unknown backend error"}
            </p>
          </div>
        </div>
      )}

      <AdminDataTable
        rows={balances ?? []}
        columns={columns}
        isLoading={isPending}
        getRowKey={(row) => row.userId}
        onRowClick={(row) => setActive(row)}
        getRowLabel={(row) => `Record payment to ${row.userName}`}
        searchPlaceholder="Search by name"
        searchValue={(row) => row.userName}
        emptyTitle="Nothing owed right now"
        emptyDescription="When a sale settles, the artist's payout shows here. Transfer the money from your bank, then mark it as paid."
        emptyIcon={Wallet}
      />

      <RecordPaymentDialog
        row={active}
        accountType={accountType}
        onClose={() => setActive(null)}
      />
    </>
  );
}

function RecordPaymentDialog({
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
  const [showWriteoff, setShowWriteoff] = useState(false);
  const [writeoffReason, setWriteoffReason] = useState("");
  const push = usePushPayoutMutation();
  const writeoff = useWriteOffPayableBalanceMutation();

  // Default to the deliverable (pay-safe) balance every time the
  // dialog opens. Owner 2 Jan 2027: don't let admin push money for
  // undelivered orders — the ledger check at
  // pushWithdrawalAsAdmin enforces the same cap server-side.
  const open = row !== null;
  const deliverable = row?.deliverableRupees ?? 0;
  const pending = row?.pendingRequestedRupees ?? 0;
  const available = Math.max(0, deliverable - pending);
  const heldUntilDelivery = row
    ? Math.max(0, row.balanceRupees - row.deliverableRupees)
    : 0;

  function handleOpenChange(next: boolean) {
    if (!next) {
      setAmount("");
      setReference("");
      setShowWriteoff(false);
      setWriteoffReason("");
      onClose();
    }
  }

  async function handleWriteoff() {
    if (!row) return;
    if (writeoffReason.trim().length < 10) {
      toast.error("Reason must be at least 10 characters");
      return;
    }
    try {
      const { zeroedRupees } = await writeoff.mutateAsync({
        ownerId: row.userId,
        accountType,
        reason: writeoffReason.trim(),
      });
      toast.success(
        `Wrote off ${formatINR(zeroedRupees)} from ${row.userName}'s balance`,
      );
      handleOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't write off";
      toast.error(message);
    }
  }

  async function handleRecord() {
    if (!row) return;
    if (!row.hasBankOnFile) {
      toast.error(
        `${row.userName} hasn't added bank details yet — they need to fill those in before you can send money.`,
      );
      return;
    }
    const amountRupees = Number(amount);
    if (!Number.isFinite(amountRupees) || amountRupees <= 0) {
      toast.error("Enter the amount you transferred");
      return;
    }
    if (amountRupees > available) {
      toast.error(
        `Amount exceeds what's owed (${formatINR(available)}). Reduce and try again.`,
      );
      return;
    }
    try {
      await push.mutateAsync({
        userId: row.userId,
        accountType,
        amountRupees,
        reference: reference.trim() || undefined,
      });
      toast.success(
        `Recorded ${formatINR(amountRupees)} paid to ${row.userName}`,
      );
      handleOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't record the payment";
      toast.error(message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="size-4" />
            Record payment
          </DialogTitle>
        </DialogHeader>

        {row && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Transfer the money from your bank to the account below, then come
              back here and mark it as paid.
            </p>

            <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
              <p className="font-medium text-foreground">{row.userName}</p>
              <p className="text-xs text-muted-foreground capitalize">
                {row.userRole} · {ACCOUNT_LABELS[accountType]}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Ready to pay:{" "}
                <span className="font-medium tabular-nums text-foreground">
                  {formatINR(available)}
                </span>
              </p>
              {heldUntilDelivery > 0 && (
                <p className="mt-0.5 text-xs text-amber-600 dark:text-amber-400">
                  {formatINR(heldUntilDelivery)} held until the order is
                  delivered — will release automatically once delivery is
                  confirmed.
                </p>
              )}
            </div>

            <BankDetailsPanel
              ownerId={row.userId}
              hasBankOnFile={row.hasBankOnFile}
            />

            <BalanceBreakdown ownerId={row.userId} accountType={accountType} />

            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">
                Amount paid (₹)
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
                blank and added later.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleRecord}
                disabled={push.isPending || !amount || !row.hasBankOnFile}
              >
                <Banknote className="mr-2 size-4" />
                {push.isPending ? "Recording…" : "Mark as paid"}
              </Button>
            </div>

            {/* Write-off path — hidden behind a "not a real sale" toggle
                so it never competes visually with the primary
                mark-as-paid action. Used for test/seed data cleanup. */}
            <div className="border-t border-border pt-3">
              {!showWriteoff ? (
                <button
                  type="button"
                  onClick={() => setShowWriteoff(true)}
                  className="text-xs text-muted-foreground underline underline-offset-2 hover:text-destructive"
                >
                  This isn&rsquo;t a real sale — write it off
                </button>
              ) : (
                <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-3">
                  <p className="text-xs font-medium text-destructive">
                    Write off {formatINR(row.balanceRupees)} — non-reversible
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Posts a balanced compensating entry so the ledger stays
                    consistent. Shows in the audit log with your reason.
                  </p>
                  <Input
                    placeholder="Reason (e.g. test data from November seed)"
                    value={writeoffReason}
                    onChange={(e) => setWriteoffReason(e.target.value)}
                    className="h-8 text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setShowWriteoff(false);
                        setWriteoffReason("");
                      }}
                    >
                      Back
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleWriteoff}
                      disabled={
                        writeoff.isPending || writeoffReason.trim().length < 10
                      }
                    >
                      {writeoff.isPending ? "Writing off…" : "Confirm write-off"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Client 1 Jan 2027: "how do we have so many owed?" — admin couldn't
// tell which balances were from real sales vs seeded/test data. This
// breakdown shows the underlying ledger entries so admin can see
// "this ₹1,12,320 is from three historic sales from Nov" before
// deciding to transfer money.
function BalanceBreakdown({
  ownerId,
  accountType,
}: {
  ownerId: string;
  accountType: PayableAccountType;
}) {
  const { data, isPending } = useAdminPayableBalanceTransactions(accountType, ownerId);

  if (isPending) {
    return (
      <p className="text-xs text-muted-foreground">Loading breakdown…</p>
    );
  }
  if (!data || data.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No individual ledger entries — the balance may have been set by a
        seed or backfill.
      </p>
    );
  }

  const credits = data.filter((t) => t.amountRupees > 0);
  const debits = data.filter((t) => t.amountRupees < 0);
  const visible = credits.slice(0, 5);
  const moreCount = credits.length - visible.length;

  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground">
        What this balance is made of
      </p>
      <ul className="space-y-1 rounded-md border border-border bg-muted/20 p-2 text-xs">
        {visible.map((t) => (
          <li
            key={t.id}
            className="flex items-center justify-between gap-2"
          >
            <span className="min-w-0 truncate text-foreground">
              {humanizeReason(t.reason)}
              {t.relatedOrderId && (
                <span className="ml-1 text-muted-foreground">
                  · order {t.relatedOrderId.slice(0, 8)}
                </span>
              )}
              <span className="ml-1 text-muted-foreground">
                · {formatShortDate(t.createdAt)}
              </span>
            </span>
            <span className="shrink-0 font-mono tabular-nums text-emerald-400">
              +{formatINR(t.amountRupees)}
            </span>
          </li>
        ))}
        {moreCount > 0 && (
          <li className="pt-1 text-muted-foreground">
            + {moreCount} older entr{moreCount === 1 ? "y" : "ies"}
          </li>
        )}
        {debits.length > 0 && (
          <li className="pt-1 text-muted-foreground">
            {debits.length} payout(s) already deducted
          </li>
        )}
      </ul>
    </div>
  );
}

function humanizeReason(reason: string): string {
  switch (reason) {
    case "marketplace_settlement":
      return "Marketplace sale";
    case "aggregator_commission":
      return "Aggregator commission";
    case "oeuvre_resale_royalty":
      return "Oeuvre resale royalty";
    case "withdrawal_payout":
      return "Payout";
    default:
      return reason.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// Reveals full bank details (account number, IFSC, holder name) so
// admin can actually do the NEFT. Client 2 Jan 2027 screenshot showed
// the dialog only had a masked "••8770" — impossible to transfer with
// that. Each field has a Copy button so admin can paste directly into
// their banking app. PII access is logged server-side.
function BankDetailsPanel({
  ownerId,
  hasBankOnFile: _hasBankOnFile,
}: {
  ownerId: string;
  // Kept for API parity with the row's "Bank on file" column but no
  // longer gates rendering — that column only reflects the masked
  // account + IFSC pair and was driving false "missing" banners when
  // the user had bank details saved but no bankHolderName. Client
  // flagged this 2 Jan 2027. The endpoint response is now the single
  // source of truth; this prop is ignored.
  hasBankOnFile: boolean;
}) {
  const { data, isPending, isError, error } =
    useAdminPayableBalanceBankDetails(ownerId);

  if (isPending) {
    return (
      <div className="rounded-md border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        Loading bank details…
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        <div>
          <p className="font-medium">Couldn&rsquo;t load bank details</p>
          <p className="mt-0.5 opacity-90">
            {error instanceof Error ? error.message : "Try again."}
          </p>
        </div>
      </div>
    );
  }

  const account = data?.accountNumber ?? null;
  const ifsc = data?.ifsc ?? null;
  const holder = data?.holderName ?? null;
  // Block ONLY when every field is empty — that's the "user has never
  // added bank details" case. If even one field is present (common:
  // artist saved account+IFSC but skipped holder name), show what we
  // have — admin can still do the NEFT by looking up the holder name
  // from KYC if needed. Client 2 Jan 2027 hit this exact case with
  // Sai Mudhiraj's approved payout account.
  if (!account && !ifsc && !holder) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        <div>
          <p className="font-medium">No bank details on file</p>
          <p className="mt-0.5 opacity-90">
            Ask the artist to add their account number, IFSC, and holder
            name on their profile before you can pay them out.
          </p>
        </div>
      </div>
    );
  }

  const missing = [
    !account && "account number",
    !ifsc && "IFSC",
    !holder && "holder name",
  ].filter(Boolean) as string[];

  return (
    <div className="rounded-md border border-gold/40 bg-gold/5 p-3">
      <p className="text-xs font-medium text-foreground">
        Bank details — transfer to this account
      </p>
      <div className="mt-2 space-y-1.5">
        <BankField label="Account number" value={account} />
        <BankField label="IFSC" value={ifsc} />
        <BankField label="Account holder" value={holder} />
      </div>
      {missing.length > 0 && (
        <p className="mt-2 text-[10px] text-amber-600 dark:text-amber-400">
          Missing on profile: {missing.join(", ")}. Check the artist&rsquo;s
          KYC if you need to fill a gap.
        </p>
      )}
      <p className="mt-1 text-[10px] text-muted-foreground">
        Access logged to audit trail. Copy fields into your banking app.
      </p>
    </div>
  );
}

function BankField({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const canCopy = !!value;
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // older browsers: fall back silently
    }
  }
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="truncate font-mono text-sm tabular-nums text-foreground">
          {value ?? "—"}
        </p>
      </div>
      {canCopy && (
        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-md border border-border bg-background p-1.5 text-muted-foreground transition-colors hover:border-gold hover:text-foreground"
          aria-label={`Copy ${label}`}
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-500" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      )}
    </div>
  );
}
