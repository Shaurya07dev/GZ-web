"use client";

import { Receipt } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { useAdminOeuvreSettlements } from "@/hooks/useAdminOeuvre";
import type {
  AdminOeuvreArtistLiability,
  AdminOeuvreSettlement,
} from "@/services/adminOeuvreService";

// One row per captured Oeuvre resale fee. The split is pinned at
// capture time on the ledger row, so historical totals here never
// shift if we later change the fee rate.
export default function AdminOeuvreSettlementsPage() {
  const { data, isPending } = useAdminOeuvreSettlements();
  const settlements = data?.settlements ?? [];
  const liabilities = data?.artistLiabilities ?? [];

  const totalPlatform = settlements.reduce((sum, s) => sum + s.platformSharePaise, 0);
  const totalArtist = settlements.reduce((sum, s) => sum + s.artistSharePaise, 0);
  const totalFees = totalPlatform + totalArtist;

  const columns: AdminDataTableColumn<AdminOeuvreSettlement>[] = [
    {
      key: "artwork",
      header: "Artwork",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{row.artworkTitle}</p>
          <p className="truncate text-xs text-muted-foreground">Transfer {row.transferId}</p>
        </div>
      ),
      sortable: true,
      sortValue: (r) => r.artworkTitle,
    },
    {
      key: "from",
      header: "Seller (paid fee)",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{row.fromDisplayName}</p>
          <p className="truncate text-xs text-muted-foreground">{row.fromEmail}</p>
        </div>
      ),
    },
    {
      key: "artist",
      header: "Artist (2% royalty)",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{row.artistDisplayName}</p>
          <p className="truncate text-xs text-muted-foreground">{row.artistEmail}</p>
        </div>
      ),
    },
    {
      key: "price",
      header: "Price",
      render: (row) => (
        <span className="text-sm tabular-nums text-foreground">{formatInr(row.givingPricePaise)}</span>
      ),
      sortable: true,
      sortValue: (r) => r.givingPricePaise,
    },
    {
      key: "fee",
      header: "Fee (5%)",
      render: (row) => (
        <div className="flex flex-col items-start tabular-nums">
          <span className="text-sm text-foreground">{formatInr(row.feeAmountPaise)}</span>
          <span className="text-[10px] text-muted-foreground">
            {formatInr(row.artistSharePaise)} artist + {formatInr(row.platformSharePaise)} platform
          </span>
        </div>
      ),
      sortable: true,
      sortValue: (r) => r.feeAmountPaise,
    },
    {
      key: "captured",
      header: "Captured",
      render: (row) => (
        <span className="text-xs text-muted-foreground">{formatDateTime(row.capturedAt)}</span>
      ),
      sortable: true,
      sortValue: (r) => -new Date(r.capturedAt).getTime(),
    },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Oeuvre settlements"
        description="Every captured resale fee, split 2% artist royalty + 3% platform. Artist shares are credited to the Oeuvre royalty ledger; artists file payouts from their earnings page and the requests land in /admin/oeuvre/withdrawals."
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard
          label="Total resale fees"
          value={formatInr(totalFees)}
          hint={`${settlements.length} captured settlement${settlements.length === 1 ? "" : "s"}`}
        />
        <SummaryCard
          label="Platform revenue"
          value={formatInr(totalPlatform)}
          hint="3% of each resale"
        />
        <SummaryCard
          label="Artist royalties owed"
          value={formatInr(totalArtist)}
          hint={`Across ${liabilities.length} artist${liabilities.length === 1 ? "" : "s"}`}
          highlight
        />
      </div>

      {liabilities.length > 0 && (
        <div className="rounded-lg border border-border bg-background">
          <div className="border-b border-border px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Artist liabilities
            </h3>
            <p className="text-xs text-muted-foreground">
              Who we owe royalties to, largest first — sum of the 2% royalty share across
              every resale credited to this artist. Artists see the same balance on their
              earnings page and can request payouts themselves; approve those at{" "}
              <a className="underline" href="/admin/oeuvre/withdrawals">
                /admin/oeuvre/withdrawals
              </a>
              .
            </p>
          </div>
          <div className="divide-y divide-border">
            {liabilities.map((row) => (
              <ArtistLiabilityRow key={row.artistUserId} row={row} />
            ))}
          </div>
        </div>
      )}

      <AdminDataTable
        rows={settlements}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.transferId}
        searchPlaceholder="Search by piece, seller, or artist"
        searchValue={(r) =>
          `${r.artworkTitle} ${r.fromDisplayName} ${r.fromEmail} ${r.artistDisplayName} ${r.artistEmail} ${r.providerPaymentId}`
        }
        emptyTitle="No Oeuvre settlements yet"
        emptyDescription="A row appears here the first time an Oeuvre user pays a resale fee."
        emptyIcon={Receipt}
      />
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

function ArtistLiabilityRow({ row }: { row: AdminOeuvreArtistLiability }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">
          {row.artistDisplayName}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {row.artistEmail} · {row.settlementCount} settlement
          {row.settlementCount === 1 ? "" : "s"}
        </p>
      </div>
      <span className="font-display text-base font-semibold tabular-nums text-foreground">
        {formatInr(row.totalArtistSharePaise)}
      </span>
    </div>
  );
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
