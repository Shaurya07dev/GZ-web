"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, Gem, Loader2, Sparkles, Star, Unlink, X } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { RejectReasonDialog } from "@/features/admin/reject-reason-dialog";
import {
  useAdminOeuvreApproveMutation,
  useAdminOeuvreArtworks,
  useAdminOeuvreMarkCommissionMutation,
  useAdminOeuvreRejectMutation,
  useAdminOeuvreUnlinkNfcMutation,
} from "@/hooks/useAdminOeuvre";
import type { AdminOeuvreArtwork, AdminOeuvreReviewStatus } from "@/services/adminOeuvreService";
import { cn } from "@/lib/utils";

const PUBLIC_ART_URL = (process.env.NEXT_PUBLIC_OEUVRE_SITE_URL ?? "https://galleryzone.art").replace(/\/$/, "");

export default function AdminOeuvreArtworksPage() {
  const { data, isPending } = useAdminOeuvreArtworks();
  const rows = data?.artworks ?? [];

  const [unlinkTarget, setUnlinkTarget] = useState<AdminOeuvreArtwork | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminOeuvreArtwork | null>(null);
  const unlinkMutation = useAdminOeuvreUnlinkNfcMutation();
  const approveMutation = useAdminOeuvreApproveMutation();
  const rejectMutation = useAdminOeuvreRejectMutation();
  const commissionMutation = useAdminOeuvreMarkCommissionMutation();

  const submittedCount = rows.filter((r) => r.reviewStatus === "submitted").length;

  const columns: AdminDataTableColumn<AdminOeuvreArtwork>[] = [
    {
      key: "title",
      header: "Piece",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">
            {row.title}
            {row.isCommission && (
              <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium text-gold-bright">
                <Sparkles className="size-2.5" />
                Commission
              </span>
            )}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {row.artistName ? `by ${row.artistName} · ` : ""}
            {capitalize(row.artForm.replace("_", " "))}
            {row.medium ? ` · ${row.medium}` : ""}
          </p>
        </div>
      ),
      sortable: true,
      sortValue: (r) => r.title,
    },
    {
      key: "owner",
      header: "Owner",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{row.ownerDisplayName}</p>
          <p className="truncate text-xs text-muted-foreground">{row.ownerEmail}</p>
        </div>
      ),
      sortable: true,
      sortValue: (r) => r.ownerDisplayName,
    },
    {
      key: "review",
      header: "Review",
      render: (row) => <ReviewBadge status={row.reviewStatus} rejectReason={row.rejectReason} />,
      sortable: true,
      sortValue: (r) => reviewRank(r.reviewStatus),
    },
    {
      key: "nfc",
      header: "NFC",
      render: (row) => {
        if (!row.hasNfc) return <span className="text-xs text-muted-foreground">Not linked</span>;
        const locked = row.nfc?.lockedAt;
        return (
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${locked ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" : "border-gold/40 bg-gold/10 text-gold-bright"}`}
          >
            {locked ? "Linked + locked" : "Linked"}
          </span>
        );
      },
      sortable: true,
      sortValue: (r) => (r.nfc?.lockedAt ? 2 : r.hasNfc ? 1 : 0),
    },
    {
      key: "createdAt",
      header: "Added",
      render: (row) => (
        <span className="text-xs text-muted-foreground">{formatDate(row.createdAt)}</span>
      ),
      sortable: true,
      sortValue: (r) => -new Date(r.createdAt).getTime(),
    },
    {
      key: "actions",
      header: "Actions",
      render: (row) => (
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {row.reviewStatus === "submitted" && (
            <>
              <Button
                variant="default"
                size="sm"
                disabled={approveMutation.isPending}
                onClick={async () => {
                  try {
                    await approveMutation.mutateAsync(row.id);
                    toast.success(`Approved "${row.title}"`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Couldn't approve");
                  }
                }}
              >
                <Check className="size-3.5" />
                Approve
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRejectTarget(row)}
              >
                <X className="size-3.5" />
                Reject
              </Button>
            </>
          )}
          {row.reviewStatus === "approved" && (
            <Button
              variant="ghost"
              size="sm"
              disabled={commissionMutation.isPending}
              onClick={async () => {
                try {
                  await commissionMutation.mutateAsync({
                    artworkId: row.id,
                    isCommission: !row.isCommission,
                  });
                  toast.success(row.isCommission ? "Unmarked commission" : "Marked as commission");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Couldn't update");
                }
              }}
              title={row.isCommission ? "Remove commission badge" : "Mark this piece as commissioned"}
            >
              <Star className={cn("size-3.5", row.isCommission && "fill-gold text-gold")} />
              {row.isCommission ? "Unmark" : "Commission"}
            </Button>
          )}
          <Link
            href={`${PUBLIC_ART_URL}/verify/oeuvre/${encodeURIComponent(row.passportId)}`}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-gold-bright underline-offset-2 hover:underline whitespace-nowrap"
          >
            Passport ↗
          </Link>
          {row.hasNfc && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setUnlinkTarget(row)}
              title="Force-unlink the NFC tag (reason required; audit-logged)."
            >
              {unlinkMutation.isPending && unlinkMutation.variables?.artworkId === row.id ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Unlink className="size-3.5" />
              )}
              Unlink
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <AdminPageHeader
          title="Oeuvre artworks"
          description="Review submissions, approve for public passport + NFC, flag commissions, force-unlink NFC tags."
        />
        {submittedCount > 0 && (
          <div className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-gold-bright">
            {submittedCount} waiting for review
          </div>
        )}
      </div>
      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search by title, artist, or owner"
        searchValue={(r) => `${r.title} ${r.artistName} ${r.ownerDisplayName} ${r.ownerEmail}`}
        filters={[
          {
            key: "review",
            label: "Review",
            options: [
              { value: "submitted", label: "Waiting for review" },
              { value: "approved", label: "Approved" },
              { value: "rejected", label: "Rejected" },
              { value: "draft", label: "Draft" },
            ],
            matches: (r, v) => r.reviewStatus === v,
            defaultValue: "submitted",
          },
        ]}
        emptyTitle="No Oeuvre artworks yet"
        emptyDescription="Pieces appear here as soon as a user registers one on galleryzone.art."
        emptyIcon={Gem}
      />

      <RejectReasonDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null);
        }}
        title={unlinkTarget ? `Unlink NFC on "${unlinkTarget.title}"` : "Unlink NFC"}
        description={
          unlinkTarget ? (
            <p className="text-sm">
              Clears the tag UID from this piece so a replacement chip can be
              linked. The physical lock on the chip isn&rsquo;t affected.
              <br />
              <span className="text-xs text-muted-foreground">
                Reason is audit-logged against your admin account.
              </span>
            </p>
          ) : null
        }
        label="Reason"
        placeholder="e.g. Chip reported damaged — owner sending replacement"
        confirmLabel="Unlink NFC"
        helpText="Required. Stored in the audit log."
        isPending={unlinkMutation.isPending}
        onSubmit={async (reason) => {
          if (!unlinkTarget) return;
          try {
            await unlinkMutation.mutateAsync({ artworkId: unlinkTarget.id, reason });
            toast.success(`Unlinked NFC on "${unlinkTarget.title}"`);
            setUnlinkTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Couldn't unlink");
          }
        }}
      />

      <RejectReasonDialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
        title={rejectTarget ? `Reject "${rejectTarget.title}"?` : "Reject piece"}
        description={
          rejectTarget ? (
            <p className="text-sm">
              Sends the owner an email with your reason. The piece goes back
              to a draft-like state; they can edit + resubmit.
            </p>
          ) : null
        }
        label="What needs to change?"
        placeholder="e.g. Photos are too dark — please re-shoot in daylight"
        confirmLabel="Send rejection"
        helpText="Owner gets this reason by email."
        isPending={rejectMutation.isPending}
        onSubmit={async (reason) => {
          if (!rejectTarget) return;
          try {
            await rejectMutation.mutateAsync({ artworkId: rejectTarget.id, reason });
            toast.success(`Rejected "${rejectTarget.title}"`);
            setRejectTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Couldn't reject");
          }
        }}
      />
    </div>
  );
}

function ReviewBadge({ status, rejectReason }: { status: AdminOeuvreReviewStatus; rejectReason: string | null }) {
  if (status === "submitted") {
    return (
      <span className="inline-flex rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-[11px] font-medium text-gold-bright">
        Waiting for review
      </span>
    );
  }
  if (status === "approved") {
    return (
      <span className="inline-flex rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        Approved
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span
        className="inline-flex rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300"
        title={rejectReason ?? ""}
      >
        Rejected
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">Draft</span>;
}

function reviewRank(s: AdminOeuvreReviewStatus): number {
  // Submitted first — that's what admin's actioning
  return s === "submitted" ? 0 : s === "rejected" ? 1 : s === "draft" ? 2 : 3;
}

function capitalize(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
