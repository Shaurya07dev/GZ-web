"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Gem, Loader2, Unlink } from "lucide-react";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import {
  AdminDataTable,
  type AdminDataTableColumn,
} from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { RejectReasonDialog } from "@/features/admin/reject-reason-dialog";
import {
  useAdminOeuvreArtworks,
  useAdminOeuvreUnlinkNfcMutation,
} from "@/hooks/useAdminOeuvre";
import type { AdminOeuvreArtwork } from "@/services/adminOeuvreService";

const PUBLIC_ART_URL = (process.env.NEXT_PUBLIC_OEUVRE_SITE_URL ?? "https://galleryzone.art").replace(/\/$/, "");

export default function AdminOeuvreArtworksPage() {
  const { data, isPending } = useAdminOeuvreArtworks();
  const rows = data?.artworks ?? [];

  const [unlinkTarget, setUnlinkTarget] = useState<AdminOeuvreArtwork | null>(null);
  const unlinkMutation = useAdminOeuvreUnlinkNfcMutation();

  const columns: AdminDataTableColumn<AdminOeuvreArtwork>[] = [
    {
      key: "title",
      header: "Piece",
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{row.title}</p>
          <p className="truncate text-xs text-muted-foreground">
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
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <Link
            href={`${PUBLIC_ART_URL}/verify/oeuvre/${encodeURIComponent(row.passportId)}`}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-gold-bright underline-offset-2 hover:underline"
          >
            Open passport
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
      <AdminPageHeader
        title="Oeuvre artworks"
        description="Every registered self-custody piece. Admin can force-unlink an NFC tag for defective or reported chips."
      />
      <AdminDataTable
        rows={rows}
        columns={columns}
        isLoading={isPending}
        getRowKey={(r) => r.id}
        searchPlaceholder="Search by title or owner"
        searchValue={(r) => `${r.title} ${r.ownerDisplayName} ${r.ownerEmail}`}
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
    </div>
  );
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
