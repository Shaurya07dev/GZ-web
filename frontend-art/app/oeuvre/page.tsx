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

export default function OeuvreDashboardPage() {
  const { ready } = useRequireAuth();
  const { user } = useAuthState();
  const qc = useQueryClient();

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
          <div style={{ marginBottom: "var(--sp-5)" }}>
            <p className="eyebrow" style={{ marginBottom: 8 }}>Almost there</p>
            <h1 className="wordmark">Enable Oeuvre</h1>
            <p className="muted" style={{ marginTop: 6 }}>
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

  const artworks = artworksQuery.data?.artworks ?? [];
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
            <p className="eyebrow" style={{ marginBottom: 8 }}>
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
          <div
            className="card"
            style={{
              marginBottom: "var(--sp-5)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "var(--sp-3)",
              flexWrap: "wrap",
            }}
          >
            <div>
              <p className="eyebrow" style={{ marginBottom: 4 }}>Artist royalties</p>
              <p style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>
                ₹{(earningsQuery.data.balancePaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className="muted" style={{ fontSize: "0.85rem", fontWeight: 400 }}>
                  {" "}available to withdraw
                </span>
              </p>
            </div>
            <Link href="/oeuvre/earnings" className="btn btn-primary">
              Request payout
            </Link>
          </div>
        )}

        {incomingPending.length > 0 && (
          <div className="card card-highlight" style={{ marginBottom: "var(--sp-5)" }}>
            <p className="eyebrow">Action needed</p>
            <h3 style={{ margin: "6px 0 4px", color: "var(--gold-bright)" }}>
              {incomingPending.length} {incomingPending.length === 1 ? "piece is" : "pieces are"} waiting for you
            </h3>
            <p className="muted" style={{ fontSize: "0.9rem" }}>
              Review each incoming transfer to accept or reject it.
            </p>
            <ul
              style={{
                margin: "var(--sp-4) 0 0",
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: "var(--sp-2)",
              }}
            >
              {incomingPending.map((t) => (
                <li
                  key={t.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "var(--sp-3)",
                    padding: "var(--sp-3) var(--sp-4)",
                    background: "var(--bg-elev-2)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p style={{ margin: 0, fontWeight: 500 }}>{t.artworkTitle}</p>
                    <p className="muted" style={{ fontSize: "0.82rem", marginTop: 2 }}>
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
          <div className="grid-cards">
            {artworks.map((a) => (
              <ArtworkCard key={a.id} artwork={a} />
            ))}
          </div>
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
            style={{ objectFit: "cover" }}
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
      </div>
    </Link>
  );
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
