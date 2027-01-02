import Link from "next/link";
import { ArrowRight, Wallet } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { SettlementTable } from "@/features/admin/commerce/settlement-table";
import { DownloadExcelButton } from "@/components/shared/download-excel-button";

export const metadata = {
  title: "Settlements | GalleryZone Admin",
};

/**
 * Settlements landing page — the historical split-log view.
 *
 * Client 2 Jan 2027: "Settlement not processing for galleryzone admin."
 * Explanation: marketplace sales post money directly to the ledger
 * (artist_payable / aggregator_payable) as soon as payment captures;
 * they don't write per-sale SettlementDoc rows the old flow expected.
 * So this page shows a frozen historical view (Oeuvre royalties + any
 * legacy seeds) and the real pay-artist work moved to Artist balances.
 * The prompt at the top makes that explicit instead of leaving admin
 * staring at an empty table.
 */
export default function AdminSettlementsPage() {
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <AdminPageHeader
          title="Settlements"
          description="How each sale was split between artist, aggregator, and platform."
        />
        <DownloadExcelButton endpoint="settlements.xlsx" />
      </div>

      <div className="flex items-start gap-3 rounded-lg border border-gold/40 bg-gold/5 p-4">
        <Wallet className="mt-0.5 size-5 shrink-0 text-gold-bright" />
        <div className="flex-1">
          <p className="text-sm font-semibold text-foreground">
            Paying artists now lives on Artist balances
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Marketplace sales post to the ledger the moment payment captures
            — no separate settlement row is written. Use Artist balances to
            see everyone with money owed, transfer from your bank, and mark
            as paid. This page stays as a historical split log (Oeuvre
            royalties + legacy rows).
          </p>
          <Link
            href="/admin/moderation/artist-balances"
            className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Open Artist balances
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>

      <SettlementTable />
    </div>
  );
}
