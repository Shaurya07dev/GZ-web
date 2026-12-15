"use client";

import { use, useState } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { UserDetailHeader } from "@/features/admin/people/user-detail-header";
import { PickupVerificationCard } from "@/features/admin/people/pickup-verification-card";
import { AdminStatusBadge } from "@/features/admin/admin-status-badge";
import { useAdminAggregatorPortfolio } from "@/hooks/useAdminUsers";
import { AlertCircle, CheckCircle2, ExternalLink } from "lucide-react";

import { formatINR } from "@/lib/utils";

// Keyed inner body so navigating between aggregator detail pages fully
// re-mounts, avoiding the stale-data flash the artist detail page had.
// See AdminArtistDetailPage for the full note.
export default function AdminAggregatorDetailPage(
  props: PageProps<"/admin/aggregators/[aggregatorId]">,
) {
  const { aggregatorId } = use(props.params);
  return <AdminAggregatorDetailBody key={aggregatorId} aggregatorId={aggregatorId} />;
}

function AdminAggregatorDetailBody({ aggregatorId }: { aggregatorId: string }) {
  const [now] = useState(() => Date.now());
  const { data, isLoading } = useAdminAggregatorPortfolio(aggregatorId);

  if (isLoading) return null;
  if (!data) notFound();

  const { user, holdings, commissionPercent } = data;
  const sold = holdings.filter((h) => h.status === "sold_pending_settlement");
  const commissionEarned = sold.reduce((sum, holding) => {
    const markup = holding.displayPrice - holding.artwork.customerPrice;
    return sum + Math.max(0, markup) * (commissionPercent / 100);
  }, 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={user.companyName ?? user.name}
        description="Aggregator record, current consignments, and commission."
        backHref="/admin/aggregators"
        backLabel="Back to aggregators"
      />

      <UserDetailHeader user={user} />

      {/* Compliance jump-off. Full KYC / GST / Payout approvals live in
       *  dedicated queues (one admin can rip through 50 pending approvals
       *  there without opening each profile). This card surfaces each
       *  queue's status for THIS specific aggregator so from here the
       *  admin can jump straight to whichever still needs action. */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-display text-base font-semibold text-foreground">
            Compliance & payouts
          </h2>
          <p className="text-xs text-muted-foreground">
            Approvals live in dedicated queues — jump straight to this user’s row.
          </p>
        </div>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <ComplianceRow
            label="GST"
            value={user.gstin ?? null}
            status={user.gstStatus ?? null}
            href="/admin/moderation/gst"
          />
          <ComplianceRow
            label="KYC (PAN / Aadhaar)"
            value={user.pan ?? null}
            status={user.kycStatus ?? null}
            href="/admin/moderation/kyc"
          />
          <ComplianceRow
            label="Payout bank"
            value={user.bankAccountMasked ?? null}
            status={user.payoutStatus ?? null}
            href="/admin/moderation/payouts"
          />
        </ul>
      </section>

      <PickupVerificationCard user={user} />

      {/* grid-cols-1 below sm isn't decorative — see app/admin/page.tsx's
          identical comment: an implicit grid track sizes to its widest
          child's min-content instead of shrinking, overflowing the page. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          label="Active holdings"
          value={String(holdings.filter((h) => h.status === "reserved").length)}
        />
        <Stat label="Sales closed" value={String(sold.length)} />
        <Stat
          label="Commission earned"
          value={formatINR(Math.round(commissionEarned))}
        />
      </div>

      <section className="rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-display text-base font-semibold text-foreground">
            Consignments
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Works currently held, and their 30-day display windows.
          </p>
        </div>

        {holdings.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            No works on consignment.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {holdings.map((holding) => {
              const daysLeft = Math.max(
                0,
                Math.round(
                  (new Date(holding.expiresAt).getTime() - now) /
                    86_400_000,
                ),
              );
              return (
                <li key={holding.id}>
                  <Link
                    href={`/admin/artworks/${holding.artworkId}`}
                    className="flex flex-wrap items-center gap-3 px-5 py-3.5 transition-colors hover:bg-accent/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {holding.artwork.title}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {holding.advancePercent}% advance ·{" "}
                        {formatINR(holding.advanceAmount)} paid
                      </p>
                    </div>
                    <span className="text-sm tabular-nums text-foreground">
                      {formatINR(holding.displayPrice)}
                    </span>
                    <span
                      className={`text-xs tabular-nums ${daysLeft <= 3 ? "font-medium text-destructive" : "text-muted-foreground"}`}
                    >
                      {holding.status === "sold_pending_settlement"
                        ? "Sold"
                        : `${daysLeft}d left`}
                    </span>
                    <AdminStatusBadge status={holding.artwork.status} size="sm" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function ComplianceRow({
  label,
  value,
  status,
  href,
}: {
  label: string;
  value: string | null;
  status: string | null;
  href: string;
}) {
  // Normalise across 3 different enum shapes (KYC: pending/approved/rejected;
  // GST: pending/verified/rejected; Payout: not_submitted/submitted/approved/rejected)
  const normalised = (status ?? "not_submitted").toLowerCase();
  const approved = normalised === "approved" || normalised === "verified";
  const rejected = normalised === "rejected";
  const needsReview =
    normalised === "submitted" || normalised === "pending" || normalised === "pending_review";

  const StatusIcon = approved ? CheckCircle2 : AlertCircle;
  const statusColor = approved
    ? "text-emerald-500"
    : rejected
    ? "text-destructive"
    : "text-amber-500";
  const statusLabel = approved
    ? "Approved"
    : rejected
    ? "Rejected"
    : needsReview
    ? "Needs review"
    : "Not submitted";

  return (
    <li>
      <Link
        href={href}
        className="flex h-full items-start justify-between gap-2 rounded-lg border border-border bg-background/60 p-3 transition-colors hover:border-gold/40 hover:bg-accent/40"
      >
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-[0.04em] text-muted-foreground uppercase">
            {label}
          </p>
          <p className="mt-1 truncate font-mono text-sm text-foreground">
            {value ?? "—"}
          </p>
          <p className={`mt-1 flex items-center gap-1 text-xs ${statusColor}`}>
            <StatusIcon className="size-3.5" />
            {statusLabel}
          </p>
        </div>
        <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-2 font-display text-xl font-semibold tabular-nums text-foreground">
        {value}
      </p>
    </div>
  );
}
