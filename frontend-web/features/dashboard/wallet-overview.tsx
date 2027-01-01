"use client";

import {
  ArrowUpRight,
  Building2,
  Info,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import {
  useArtistWallet,
  useArtistWalletTransactions,
} from "@/hooks/useArtistWallet";
import {
  useArtistAccountProfile,
  useSaveArtistProfileMutation,
} from "@/hooks/useArtistAccount";
import { GstNumberCard } from "@/components/shared/gst-number-card";
import type { WalletTransaction } from "./dashboard-data";

// Simplified 1 Jan 2027 after client ask. The old three-card view
// ("Owed to you" / "Clearing (awaiting delivery)" / "On hold") always
// had ₹0 in the last two columns — the backend never actually held
// money for 7 days, it was aspirational copy. Artists were either
// confused about where their money "went" or assumed something was
// broken. Now: one number = what we owe them. Bank on file, then a
// list of sales with their payout status. Admin pushes payouts
// against this balance from /admin/moderation/artist-balances.

export function WalletOverview() {
  const { data: wallet } = useArtistWallet();
  const { data: transactions } = useArtistWalletTransactions();
  const { data: profile } = useArtistAccountProfile();
  const saveProfileMutation = useSaveArtistProfileMutation();

  const owed = wallet?.balance ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <OwedToYouCard
        amount={owed}
        hasBank={Boolean(profile?.bankAccountMasked && profile.bankAccountMasked.length > 0)}
      />
      <PayoutDestinationCard />
      <SalesHistoryCard transactions={transactions ?? []} />
      {profile && (
        <GstNumberCard
          value={profile.gstin ?? ""}
          onSave={(gstin) => saveProfileMutation.mutate({ gstin })}
          isPending={saveProfileMutation.isPending}
          isSuccess={saveProfileMutation.isSuccess}
          description="Used on your settlement statements and invoices. Also editable from your profile."
          // Per 31 Dec 2026 fix — GST optional for artists, no red
          // "required" badge that makes them think payouts are blocked.
          required={false}
        />
      )}
    </div>
  );
}

function OwedToYouCard({ amount, hasBank }: { amount: number; hasBank: boolean }) {
  return (
    <div className="rounded-lg border border-gold/30 bg-gradient-to-br from-gold/5 to-transparent p-6 sm:p-8">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-muted-foreground">
          Owed to you
        </span>
        <Wallet className="size-5 text-gold-bright" strokeWidth={1.75} />
      </div>
      <p className="mt-3 font-display text-4xl font-semibold tabular-nums text-foreground sm:text-5xl">
        ₹{amount.toLocaleString("en-IN")}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        GalleryZone will transfer this to your bank account. You don&rsquo;t
        need to request a payout — our team processes them directly.
      </p>
      {!hasBank && amount > 0 && (
        <div className="mt-4 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <p>
            Add your bank account below so we can send this out. No account =
            no payout.
          </p>
        </div>
      )}
    </div>
  );
}

function PayoutDestinationCard() {
  const { data: profile } = useArtistAccountProfile();

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:p-6">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-semibold text-foreground">
          Bank account on file
        </h2>
        <Link
          href="/dashboard/profile"
          className="text-xs font-medium text-gold-bright hover:underline"
        >
          {profile?.bankAccountMasked && profile.bankAccountMasked.length > 0
            ? "Change"
            : "Add bank details"}
        </Link>
      </div>

      {profile?.bankAccountMasked ? (
        <div className="flex items-center gap-3 rounded-md border border-border p-3.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-gold/30 bg-background">
            <Building2 className="size-4 text-gold-bright" strokeWidth={1.5} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground">
              {profile.bankAccountMasked}
            </p>
            <p className="text-xs text-muted-foreground">
              {profile.ifsc || "IFSC missing"}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-md border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-gold-bright" />
          <p>
            Add a bank account on your profile so GalleryZone has somewhere to
            send your settlements.
          </p>
        </div>
      )}
    </div>
  );
}

function SalesHistoryCard({
  transactions,
}: {
  transactions: WalletTransaction[];
}) {
  // Filter to just the money-in events (sales). Withdrawal rows —
  // admin-pushed payouts — surface per-sale as a "Paid on <date>"
  // note, not as separate history rows; showing both made the list
  // feel noisy. When the client says "sold but nothing here", they
  // want to see the SALE, not a separate payout row.
  const sales = transactions.filter((t) => t.amount > 0);

  return (
    <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
      <h2 className="font-display text-base font-semibold text-foreground">
        Recent sales
      </h2>
      <div
        className={`mt-3 flex flex-col ${
          sales.length > 5 ? "max-h-[360px] overflow-y-auto pr-1" : ""
        }`}
      >
        {sales.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-muted-foreground">
              No sales yet.
            </p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
              When a piece sells, the amount owed to you appears above and a
              row for that sale lands here.
            </p>
          </div>
        ) : (
          sales.map((tx) => <SaleRow key={tx.id} tx={tx} />)
        )}
      </div>
    </div>
  );
}

function SaleRow({ tx }: { tx: WalletTransaction }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-3.5 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400">
          <ArrowUpRight className="size-3.5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{tx.label}</p>
          <p className="text-xs text-muted-foreground">
            {new Date(tx.date).toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </p>
        </div>
      </div>
      <span className="shrink-0 font-mono text-sm tabular-nums text-emerald-400">
        +₹{Math.abs(tx.amount).toLocaleString("en-IN")}
      </span>
    </div>
  );
}
