"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { toast } from "sonner";
import { Check, Gem, ImageOff, Loader2, Sparkles, Star, Unlink, X } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

// Mirrors frontend-art/lib/oeuvre-service.ts#oeuvrePhotoUrl so admin sees
// the same photos an owner uploaded. Same guarded v1/images/oeuvre route
// on the backend — admin's RolesGuard lets admins through.
function oeuvrePhotoUrl(gcsPath: string): string {
  const parts = gcsPath.replace(/^oeuvre\//, "").split("/");
  if (parts.length !== 2 || !API_URL) return "";
  return `${API_URL}/v1/images/oeuvre/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}`;
}

const PUBLIC_ART_URL = (process.env.NEXT_PUBLIC_OEUVRE_SITE_URL ?? "https://galleryzone.art").replace(/\/$/, "");

export default function AdminOeuvreArtworksPage() {
  const { data, isPending } = useAdminOeuvreArtworks();
  const rows = data?.artworks ?? [];

  const [unlinkTarget, setUnlinkTarget] = useState<AdminOeuvreArtwork | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminOeuvreArtwork | null>(null);
  // Client 31 Dec 2026: "Can't see the image or about artwork while
  // reviewing". Row click now opens a dialog with photos + every
  // provenance field the owner entered, with Approve/Reject inside it.
  // The inline action buttons stay for already-reviewed pieces (unlink
  // NFC, flip commission flag) since those are one-click operations.
  const [reviewTarget, setReviewTarget] = useState<AdminOeuvreArtwork | null>(null);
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
        onRowClick={(row) => setReviewTarget(row)}
        getRowLabel={(row) => `Review ${row.title}`}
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

      <OeuvreReviewDialog
        artwork={reviewTarget}
        onClose={() => setReviewTarget(null)}
        onApprove={async () => {
          if (!reviewTarget) return;
          try {
            await approveMutation.mutateAsync(reviewTarget.id);
            toast.success(`Approved "${reviewTarget.title}"`);
            setReviewTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Couldn't approve");
          }
        }}
        onReject={() => {
          // Close the review and open the reject-reason dialog on the
          // same artwork — avoids a nested dialog which Radix handles
          // poorly.
          if (reviewTarget) {
            setRejectTarget(reviewTarget);
            setReviewTarget(null);
          }
        }}
        isApproving={approveMutation.isPending}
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

function OeuvreReviewDialog({
  artwork,
  onClose,
  onApprove,
  onReject,
  isApproving,
}: {
  artwork: AdminOeuvreArtwork | null;
  onClose: () => void;
  onApprove: () => Promise<void>;
  onReject: () => void;
  isApproving: boolean;
}) {
  const open = artwork !== null;
  const canDecide = artwork?.reviewStatus === "submitted";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gem className="size-4 text-gold-bright" />
            {artwork?.title ?? "Review piece"}
          </DialogTitle>
        </DialogHeader>
        {artwork && (
          <div className="space-y-4">
            {artwork.photoPaths.length === 0 ? (
              <div className="flex items-center justify-center rounded-md border border-dashed border-border bg-muted/20 py-8 text-sm text-muted-foreground">
                <ImageOff className="mr-2 size-4" />
                No photos uploaded yet
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {artwork.photoPaths.map((p, i) => {
                  const url = oeuvrePhotoUrl(p);
                  if (!url) return null;
                  return (
                    <div
                      key={p}
                      className="relative aspect-square overflow-hidden rounded-md border border-border bg-muted/20"
                    >
                      <Image
                        src={url}
                        alt={`${artwork.title} photo ${i + 1}`}
                        fill
                        sizes="(max-width: 640px) 45vw, 180px"
                        className="object-cover"
                        unoptimized
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <DetailRow label="Artist" value={artwork.artistName || "—"} />
              <DetailRow label="Art form" value={capitalize(artwork.artForm.replace("_", " "))} />
              <DetailRow label="Medium" value={artwork.medium || "—"} />
              <DetailRow label="Dimensions" value={artwork.dimensions || "—"} />
              <DetailRow
                label="Year"
                value={artwork.yearCreated ? String(artwork.yearCreated) : "—"}
              />
              <DetailRow label="Passport ID" value={artwork.passportId} mono />
              <DetailRow label="Owner" value={`${artwork.ownerDisplayName} (${artwork.ownerEmail})`} span={2} />
              {artwork.acquiredNote && (
                <DetailRow label="Acquired" value={artwork.acquiredNote} span={2} />
              )}
            </dl>

            {artwork.description && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">
                  About this piece
                </p>
                <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/20 p-3 text-sm text-foreground">
                  {artwork.description}
                </p>
              </div>
            )}

            {artwork.reviewStatus === "rejected" && artwork.rejectReason && (
              <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm">
                <p className="font-medium text-red-300">Previously rejected</p>
                <p className="mt-1 text-red-200">{artwork.rejectReason}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              {canDecide && (
                <>
                  <Button variant="outline" onClick={onReject}>
                    <X className="mr-1 size-3.5" />
                    Reject
                  </Button>
                  <Button onClick={onApprove} disabled={isApproving}>
                    {isApproving ? (
                      <Loader2 className="mr-1 size-3.5 animate-spin" />
                    ) : (
                      <Check className="mr-1 size-3.5" />
                    )}
                    Approve
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({
  label,
  value,
  mono,
  span,
}: {
  label: string;
  value: string;
  mono?: boolean;
  span?: 2;
}) {
  return (
    <div className={span === 2 ? "col-span-2" : undefined}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 text-sm text-foreground",
          mono && "font-mono text-xs",
        )}
      >
        {value}
      </dd>
    </div>
  );
}
