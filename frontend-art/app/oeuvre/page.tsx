"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { ApiError } from "@/lib/api";
import {
  oeuvreService,
  oeuvrePhotoUrl,
  type OeuvreArtwork,
  type OeuvreTransfer,
} from "@/lib/oeuvre-service";

type ArtworkSort = "newest" | "oldest" | "passport" | "title";

export default function OeuvreDashboardPage() {
  const { ready } = useRequireAuth();
  const { user } = useAuthState();
  const qc = useQueryClient();
  const [sortBy, setSortBy] = useState<ArtworkSort>("newest");

  const enableMutation = useMutation({
    mutationFn: () => oeuvreService.enable(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
    },
  });
  const didAutoEnable = useRef(false);
  useEffect(() => {
    if (ready && !didAutoEnable.current) {
      didAutoEnable.current = true;
      enableMutation.mutate();
    }
  }, [ready, enableMutation]);

  const artworksQuery = useQuery({
    queryKey: ["oeuvre-artworks"],
    queryFn: () => oeuvreService.listArtworks(),
    enabled: ready,
    retry: false,
  });
  const transfersQuery = useQuery({
    queryKey: ["oeuvre-transfers"],
    queryFn: () => oeuvreService.listTransfers(),
    enabled: ready,
    retry: false,
  });
  // Earnings query is best-effort — a failure shouldn't block the
  // dashboard from rendering. A value of 0 renders no nudge.
  const earningsQuery = useQuery({
    queryKey: ["oeuvre-earnings"],
    queryFn: () => oeuvreService.earnings(),
    enabled: ready,
    retry: false,
  });

  if (!ready) return null;

  const oeuvreNotEnabled = isOeuvreNotEnabledError(
    (artworksQuery.error as unknown) ?? (transfersQuery.error as unknown),
  );
  if (oeuvreNotEnabled) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow">
          <div className="page-intro">
            <p className="eyebrow">Almost there</p>
            <h1 className="wordmark">Enable Oeuvre</h1>
            <p className="page-intro-sub">
              One click adds self-custody to your account. It doesn&rsquo;t
              change anything else about your existing GalleryZone login.
            </p>
          </div>
          <div className="card">
            <ExplicitEnableButton />
          </div>
        </main>
      </>
    );
  }

  const allArtworks = artworksQuery.data?.artworks ?? [];
  // Client asked 31 Dec 2026: show the passport ID on every card (it's
  // the one thing that tells two similar pieces apart) AND let them
  // sort by it. Default stays "newest" — most owners scan for what they
  // added recently — but "ID" is useful when looking for a specific
  // piece from a handover list. Sort in render so switching is instant
  // with no query refetch.
  const artworks = sortArtworks(allArtworks, sortBy);
  const transfers = transfersQuery.data?.transfers ?? [];
  const incomingPending = transfers.filter(
    (t) => t.status === "pending" && t.toUserId != null && !isSentByMe(t, artworks),
  );
  const outgoingPending = transfers.filter((t) => t.status === "pending" && isSentByMe(t, artworks));

  const firstName = user?.displayName?.split(" ")[0] ?? "";

  return (
    <>
      <SiteHeader />
      <main className="container-wide">
        <div className="page-head">
          <div>
            <p className="eyebrow">
              {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
            </p>
            <h1 className="wordmark">Your collection</h1>
            <p>
              {artworks.length === 0
                ? "No pieces registered yet. Add the first one to create its passport."
                : `${artworks.length} ${artworks.length === 1 ? "piece" : "pieces"} in your custody.`}
            </p>
          </div>
          {artworks.length > 0 && (
            <Link href="/oeuvre/new" className="btn btn-primary">
              Add a piece
            </Link>
          )}
        </div>

        {(artworks.length > 0 || incomingPending.length > 0) && (
          <div className="stats-row">
            <div className="stat">
              <p className="stat-label">Pieces</p>
              <p className="stat-value">{artworks.length}</p>
            </div>
            <div className="stat">
              <p className="stat-label">NFC-linked</p>
              <p className="stat-value">{artworks.filter((a) => a.hasNfc).length}</p>
            </div>
            <div className="stat">
              <p className="stat-label">Incoming transfers</p>
              <p className="stat-value">{incomingPending.length}</p>
            </div>
            <div className="stat">
              <p className="stat-label">Outgoing transfers</p>
              <p className="stat-value">{outgoingPending.length}</p>
            </div>
          </div>
        )}

        {earningsQuery.data && earningsQuery.data.balancePaise > 0 && (
          <div className="card earnings-strip">
            <div>
              <p className="eyebrow">Artist royalties</p>
              <p className="earnings-strip-amount">
                ₹
                {(earningsQuery.data.balancePaise / 100).toLocaleString("en-IN", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
                <span className="earnings-strip-amount-sub">
                  available to withdraw
                </span>
              </p>
            </div>
            <Link href="/oeuvre/earnings" className="btn btn-primary">
              Request payout
            </Link>
          </div>
        )}

        {incomingPending.length > 0 && (
          <div className="card card-highlight mb-5">
            <p className="eyebrow">Action needed</p>
            <h3>
              {incomingPending.length} {incomingPending.length === 1 ? "piece is" : "pieces are"} waiting for you
            </h3>
            <p className="card-highlight-sub">
              Review each incoming transfer to accept or reject it.
            </p>
            <ul className="transfer-list">
              {incomingPending.map((t) => (
                <li key={t.id} className="list-item">
                  <div className="list-item-body">
                    <p className="list-item-title">{t.artworkTitle}</p>
                    <p className="list-item-sub">
                      Expires {formatRelative(t.expiresAt)}
                    </p>
                  </div>
                  <Link
                    href={`/oeuvre/transfers/${encodeURIComponent(t.id)}`}
                    className="btn btn-primary"
                  >
                    Review
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {artworksQuery.isPending ? (
          <p className="muted">Loading your collection…</p>
        ) : artworks.length === 0 ? (
          <div className="empty">
            <h3 className="wordmark">The first piece sets the tone</h3>
            <p>
              Title it, add a few photos, link a tag. A permanent passport is
              stamped the moment you save.
            </p>
            <Link href="/oeuvre/new" className="btn btn-primary btn-lg">
              Add your first piece
            </Link>
          </div>
        ) : (
          <>
            <div className="oeuvre-sortbar">
              <label htmlFor="oeuvre-sort" className="oeuvre-sort-label">
                Sort by
              </label>
              <select
                id="oeuvre-sort"
                className="oeuvre-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ArtworkSort)}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="passport">Passport ID (A → Z)</option>
                <option value="title">Title (A → Z)</option>
              </select>
            </div>
            <div className="grid-cards">
              {artworks.map((a) => (
                <ArtworkCard key={a.id} artwork={a} />
              ))}
            </div>
          </>
        )}
      </main>
    </>
  );
}

function ArtworkCard({ artwork }: { artwork: OeuvreArtwork }) {
  const cover = artwork.photoPaths[0];
  const coverUrl = cover ? oeuvrePhotoUrl(cover) : null;
  return (
    <Link href={`/oeuvre/${encodeURIComponent(artwork.id)}`} className="tile">
      <div className="tile-img">
        {coverUrl ? (
          <Image
            src={coverUrl}
            alt={artwork.title}
            fill
            sizes="(max-width: 600px) 90vw, 260px"
            unoptimized
          />
        ) : (
          <div className="tile-placeholder">No photos yet</div>
        )}
        {artwork.hasNfc && <span className="tile-nfc">NFC</span>}
      </div>
      <div className="tile-body">
        <p className="tile-title">{artwork.title}</p>
        <p className="tile-meta">
          {capitalize(artwork.artForm.replace("_", " "))}
          {artwork.medium ? ` · ${artwork.medium}` : ""}
        </p>
        {/* Client 31 Dec 2026: "No artwork ID in oeuvre — sort karo bhi".
            Passport ID is the one stable handle owners use when handing a
            piece over or checking a COA — surfacing it here cuts the
            "which one is this" question. Same font the passport page
            uses, so the string the owner reads matches what a buyer
            would scan. */}
        <code className="tile-passport">{artwork.passportId}</code>
      </div>
    </Link>
  );
}

function sortArtworks(
  rows: OeuvreArtwork[],
  by: ArtworkSort,
): OeuvreArtwork[] {
  const copy = [...rows];
  switch (by) {
    case "newest":
      return copy.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    case "oldest":
      return copy.sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    case "passport":
      // localeCompare with numeric: true so GZO-10 sorts after GZO-2,
      // not before — passport IDs carry an incrementing number, and
      // lexical sort would scramble that.
      return copy.sort((a, b) =>
        a.passportId.localeCompare(b.passportId, undefined, { numeric: true }),
      );
    case "title":
      return copy.sort((a, b) =>
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
      );
  }
}

function capitalize(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "soon";
  const days = Math.max(0, Math.ceil((then - Date.now()) / 86_400_000));
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

function isSentByMe(t: OeuvreTransfer, myArtworks: OeuvreArtwork[]): boolean {
  return myArtworks.some((a) => a.id === t.artworkId && a.ownerId === t.fromUserId);
}

function isOeuvreNotEnabledError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === "oeuvre_not_enabled" || error.status === 400;
  }
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string" &&
    (error as { message: string }).message.toLowerCase().includes("enable oeuvre")
  ) {
    return true;
  }
  return false;
}

function ExplicitEnableButton() {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => oeuvreService.enable(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      setError(null);
    },
    onError: (err: Error) => setError(err.message),
  });
  return (
    <>
      <button
        className="btn btn-primary btn-block btn-lg"
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? "Enabling…" : "Enable Oeuvre on this account"}
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}
