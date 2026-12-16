"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  CircleCheckBig,
  CircleX,
  GalleryVerticalEnd,
  Hourglass,
  Lock,
  ShieldOff,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { PriceTag } from "@/components/shared/price-tag";
import { DownloadDeliveryChallanButton } from "@/components/shared/download-delivery-challan-button";
import { ArtworkPassportCard } from "@/features/verify/artwork-passport-card";
import { ExpiryCountdown } from "./expiry-countdown";
import { CycleStepper } from "./cycle-stepper";
import { RecordSaleDialog } from "./record-sale-dialog";
import { RequestExtensionDialog } from "./request-extension-dialog";
import { ReportIssueDialog } from "./report-issue-dialog";
import { SuggestedArtworks } from "./suggested-artworks";
import { HOLDING_STATUS_CONFIG } from "./holding-status";
import {
  useAggregatorHolding,
} from "@/hooks/useAggregatorCollection";
import { AGGREGATOR_CYCLE_MONTHS } from "@/lib/pricing";
import { formatINR } from "@/lib/utils";
import { nfcStageOf } from "@/lib/nfc";
import { verifyUrlFor } from "@/lib/verify-url";
import type { HoldingExtensionRequest } from "@/types/aggregator";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// The "what happens next" screen the old confirm-dialog flow never had: one
// holding's full lifecycle in one place — price breakdown, expiry, the
// COA/NFC passport while it's actively yours, and what to do when a period
// ends. Reserve (reserve-artwork-page.tsx) lands here on success; the
// Inventory row (CollectionTable) links here too, so both paths meet at the
// same page.
export function HoldingDetail({ holdingId }: { holdingId: string }) {
  const { data: holding, isPending, isError } = useAggregatorHolding(holdingId);
  const [saleDialogOpen, setSaleDialogOpen] = useState(false);
  const [extensionDialogOpen, setExtensionDialogOpen] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  // Snapshotted once (react-hooks/purity forbids a bare Date.now() in render
  // — see expiry-countdown.tsx). Only used to notice "the window has already
  // passed" for the banner below; a stale-by-a-few-seconds value doesn't
  // matter for that.
  const [now] = useState(() => Date.now());

  if (isPending) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    );
  }

  if (isError || !holding) {
    return (
      <EmptyState
        icon={GalleryVerticalEnd}
        title="Holding not found"
        description="This reservation may have been removed, or the link is wrong."
        action={
          <Link
            href="/aggregator/collection"
            className="text-sm font-medium text-gold-bright hover:underline"
          >
            Back to My Inventory
          </Link>
        }
      />
    );
  }

  const { artwork } = holding;
  const status = HOLDING_STATUS_CONFIG[holding.status];
  const isReserved = holding.status === "reserved";
  const isReturned = holding.status === "returned";
  // The API takes a piece back itself once its window has passed (a sweep
  // every 15 minutes), so this only shows in the gap before that runs. Recording
  // a sale is the one thing still worth doing from here.
  const isExpired =
    isReserved && new Date(holding.expiresAt).getTime() <= now;
  // One answer per window: GalleryZone's reply stands until the window moves.
  // The API also refuses a second request while one is waiting, and once the
  // piece is already held to the end of its listing.
  const request = holding.extensionRequest;
  const canAskToKeep =
    isReserved &&
    !isExpired &&
    !holding.windowExtended &&
    request?.status !== "pending" &&
    !(request && request.previousExpiresAt === holding.expiresAt);
  // The note's rule: COA/NFC access follows the ACTIVE allocation. Once a
  // piece is returned it moves on to the next aggregator, so the passport
  // stops showing here — it isn't deleted, just no longer this aggregator's
  // to see (types/artwork.ts's coa fields live permanently on the artwork).
  const showPassport = !isReturned;
  // Whether the piece's tag is locked is the lock-before-shipping rule seen from the gallery (NFC_IMPLEMENTATION.md §4.7).
  const nfcStage = nfcStageOf(artwork);


  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <Link
        href="/aggregator/collection"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-gold-bright"
      >
        <ArrowLeft className="size-3.5" strokeWidth={2} />
        Back to My Inventory
      </Link>

      {isExpired && (
        <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">
              This piece&rsquo;s 30-day window has ended.
            </p>
            <p className="text-sm text-muted-foreground">
              GalleryZone takes it back and offers it to another aggregator,
              and your refundable advance is released after reconciliation. If it sold before then,
              record the sale now.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" onClick={() => setSaleDialogOpen(true)}>
              Record sale
            </Button>
          </div>
        </div>
      )}

      {isReturned && (
        <div className="flex flex-col gap-1 rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-sm font-medium text-foreground">
            Your period for this piece has ended.
          </p>
          <p className="text-sm text-muted-foreground">
            It has gone back to GalleryZone and is now available to another
            aggregator. Your refundable advance has been released for settlement.{" "}
            <Link
              href="/aggregator/inventory"
              className="font-medium text-gold-bright hover:underline"
            >
              Browse inventory
            </Link>{" "}
            to reserve something else.
          </p>
        </div>
      )}

      {!isReturned && nfcStage !== "linked_locked" && (
        <div id="holding-nfc-banner" role="alert" className="flex flex-col gap-3 rounded-lg border border-red-500/40 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 size-4 shrink-0 text-red-400" />
            <div>
              <p className="text-sm font-medium text-red-300">This piece&rsquo;s NFC tag is not locked</p>
              <p className="text-sm text-red-200/90">
                {nfcStage === "unlinked"
                  ? "No tag is linked to it yet. Link and lock one in the GalleryZone app before you put it on display or ship it."
                  : "Lock it in the GalleryZone app before you put it on display or ship it: it can't be dispatched to a buyer until it is."}
              </p>
            </div>
          </div>
          <a
            href={verifyUrlFor(artwork.id)}
            className="inline-flex shrink-0 items-center justify-center rounded-md border border-red-400/50 px-3 py-1.5 text-xs font-medium text-red-200 transition-colors hover:bg-red-500/10"
          >
            Open in the app
          </a>
        </div>
      )}

      <div className="flex flex-col gap-5 rounded-lg border border-border bg-card p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <div className="relative size-20 shrink-0 overflow-hidden rounded-md bg-muted">
            <Image
              src={artwork.thumbnailUrl}
              alt={artwork.title}
              fill
              sizes="80px"
              className="object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-semibold text-foreground">
              {artwork.title}
            </p>
            <p className="text-sm text-muted-foreground">
              {artwork.artistName}
            </p>
            <span
              className={`mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${status.className}`}
            >
              <status.icon className="size-3" strokeWidth={2} />
              {status.label}
            </span>
          </div>
          <PriceTag amount={holding.displayPrice} className="text-lg" showGstNote />
        </div>

        {isReserved && (
          <div className="flex flex-col gap-2.5 border-t border-border pt-4">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Display window
            </p>
            {holding.receivedAt ? (
              <>
                <ExpiryCountdown expiresAt={holding.expiresAt} className="w-40" />
                <p className="text-xs text-muted-foreground">
                  Received {formatDate(holding.receivedAt)} &middot; expires{" "}
                  {formatDate(holding.expiresAt)}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-foreground">
                  Window starts on delivery
                </p>
                <p className="text-xs text-muted-foreground">
                  Reserved {formatDate(holding.assignedAt)}. Your 30-day
                  display period will start the moment the courier marks
                  the piece delivered to your gallery.
                </p>
              </>
            )}
            {request && (
              <ExtensionStatus request={request} expiresAt={holding.expiresAt} />
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Rotation &middot; month {holding.cycleMonth ?? 1} of{" "}
            {AGGREGATOR_CYCLE_MONTHS}
          </p>
          <CycleStepper currentMonth={holding.cycleMonth ?? 1} />
        </div>

        <div className="grid grid-cols-3 gap-4 border-t border-border pt-4 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">Advance</p>
            <p className="mt-0.5 font-medium text-foreground tabular-nums">
              {formatINR(holding.advanceAmount)}
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                ({holding.advancePercent}%)
              </span>
            </p>
            {/* Escrow terms made explicit so the aggregator knows exactly when
                their money comes back if the piece doesn't sell. 14 Dec 2026
                client ask: "if unsold then it moves next aggregator, will 5%
                come back automatically?" -- answer is yes, on day 31. */}
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
              Held in escrow. Returns to your wallet automatically if the piece
              doesn&rsquo;t sell by day 30 of the display window.
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Delivery deposit</p>
            <p className="mt-0.5 font-medium text-foreground tabular-nums">
              {formatINR(holding.deliveryDeposit ?? 0)}
            </p>
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
              Covers the courier leg. Consumed whether the piece sells or
              returns &mdash; not refundable.
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Display price</p>
            <p className="mt-0.5 font-medium text-foreground tabular-nums">
              {formatINR(holding.displayPrice)}
            </p>
            <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
              What the buyer will pay at your gallery on a successful sale.
            </p>
          </div>
        </div>

        {/* E-way bill block — aggregator needs this visible so if a
            parcel hits a checkpoint they can prove the paperwork
            exists. Audit 9.2. Only renders when a bill was actually
            generated (below ₹50k the gate skips EWB entirely). */}
        {holding.ewayBillNumber && (
          <div className="flex flex-col gap-1.5 border-t border-border pt-4">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              E-way bill (attached to delivery challan)
            </p>
            <p className="font-mono text-sm text-foreground tabular-nums">
              {holding.ewayBillNumber}
            </p>
            {holding.ewayBillValidUntil && (
              <p className="text-xs text-muted-foreground">
                Valid until {formatDate(holding.ewayBillValidUntil)}
              </p>
            )}
          </div>
        )}

        {/* Delivery challan — the Rule 55 paperwork for the artist ->
            aggregator shipment leg. Only renders when the challan has
            actually been stamped (the button itself surfaces a clean
            message otherwise). */}
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Delivery challan
          </p>
          <div>
            <DownloadDeliveryChallanButton holdingId={holding.id} leg="inbound" />
          </div>
        </div>

        {isReserved && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button onClick={() => setSaleDialogOpen(true)}>
              Record sale
            </Button>
            {/* "Return" was removed 16 Dec 2026 — the 30-day auto-expire
                 sweep (HoldingExpirySweep) already releases the holding on
                 day 31 without any aggregator action, and admin keeps a
                 force-return escape hatch on /admin/reservations for
                 genuinely exceptional cases. Self-serve early returns were
                 confusing (the piece doesn't physically ship back to the
                 artist — it sits at this aggregator's gallery until the
                 next aggregator reserves it) and undermined the 30-day
                 display commitment, which is the whole point of the
                 consignment model. */}
            {canAskToKeep && (
              <Button
                variant="outline"
                onClick={() => setExtensionDialogOpen(true)}
              >
                Ask to keep it longer
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => setReportDialogOpen(true)}
              className="text-amber-300 hover:text-amber-200"
            >
              <AlertTriangle className="size-3.5" strokeWidth={2} />
              Report issue
            </Button>
          </div>
        )}
      </div>

      {showPassport ? (
        <ArtworkPassportCard
          title={artwork.title}
          artistName={artwork.artistName}
          coverImageUrl={artwork.thumbnailUrl}
          coaCertificateNumber={artwork.coaCertificateNumber}
          coaIssueDate={artwork.coaIssueDate}
        />
      ) : (
        <div className="flex items-center gap-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          <ShieldOff className="size-4 shrink-0" strokeWidth={1.75} />
          This piece&rsquo;s COA/NFC passport is only visible while it&rsquo;s
          in your active inventory.
        </div>
      )}

      <SuggestedArtworks references={[artwork]} title="Similar artworks" />

      <RecordSaleDialog
        holding={holding}
        open={saleDialogOpen}
        onOpenChange={setSaleDialogOpen}
      />

      <RequestExtensionDialog
        holding={holding}
        open={extensionDialogOpen}
        onOpenChange={setExtensionDialogOpen}
      />

      <ReportIssueDialog
        holdingId={holding.id}
        artworkTitle={artwork.title}
        open={reportDialogOpen}
        onOpenChange={setReportDialogOpen}
      />
    </div>
  );
}

const EXTENSION_TONE = {
  pending: {
    icon: Hourglass,
    title: "Waiting for GalleryZone",
    className: "border-gold/30 bg-gold/5",
  },
  approved: {
    icon: CircleCheckBig,
    title: "GalleryZone agreed",
    className: "border-emerald-500/30 bg-emerald-500/10",
  },
  declined: {
    icon: CircleX,
    title: "GalleryZone said no",
    className: "border-border bg-muted/40",
  },
} as const;

// Asking to keep a piece longer, and what GalleryZone answered. The answer
// stands for the window it was asked about.
function ExtensionStatus({
  request,
  expiresAt,
}: {
  request: HoldingExtensionRequest;
  expiresAt: string;
}) {
  const tone = EXTENSION_TONE[request.status];
  const ends = formatDate(expiresAt);
  return (
    <div
      className={`mt-1 flex items-start gap-2.5 rounded-md border p-3 ${tone.className}`}
    >
      <tone.icon className="mt-0.5 size-4 shrink-0 text-foreground/70" strokeWidth={1.75} />
      <div className="min-w-0 text-sm">
        <p className="font-medium text-foreground">{tone.title}</p>
        <p className="mt-0.5 text-muted-foreground">
          {request.status === "pending" &&
            `You asked to keep this piece longer. If it isn't approved by ${ends}, it goes back on sale and your advance is released.`}
          {request.status === "approved" && `The window now runs to ${ends}.`}
          {request.status === "declined" &&
            `The window ends on ${ends}. Then the piece goes back on sale and your advance is released.`}
        </p>
        {request.status === "pending" && (
          <p className="mt-1 text-muted-foreground">
            Your assurance: &ldquo;{request.assurance}&rdquo;
          </p>
        )}
        {request.note && (
          <p className="mt-1 text-muted-foreground">
            GalleryZone wrote: &ldquo;{request.note}&rdquo;
          </p>
        )}
      </div>
    </div>
  );
}
