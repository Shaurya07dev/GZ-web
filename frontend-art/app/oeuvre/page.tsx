"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { ApiError } from "@/lib/api";
import { oeuvreService, oeuvrePhotoUrl, type OeuvreArtwork, type OeuvreTransfer } from "@/lib/oeuvre-service";

export default function OeuvreDashboardPage() {
  const { ready } = useRequireAuth();
  const qc = useQueryClient();
  // Auto-heal: if the user's `enable()` call failed silently at sign-up
  // (admin-role rejection pre-253941c, or a swallowed network error),
  // their Firestore roles[] array still doesn't have "oeuvre" and every
  // /v2/oeuvre/* call 400s. Fire enable() once on dashboard mount —
  // it's idempotent, so already-enabled users just get a fast no-op
  // response. 16 Dec 2026.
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
    // Don't retry on 4xx — showing an auth-related error loudly is
    // better than silent retries that never succeed.
    retry: false,
  });
  const transfersQuery = useQuery({
    queryKey: ["oeuvre-transfers"],
    queryFn: () => oeuvreService.listTransfers(),
    enabled: ready,
    retry: false,
  });

  if (!ready) return null;

  // Oeuvre-not-enabled fallback: both queries will error with the same
  // code. If auto-enable also failed (e.g. missing user doc), show an
  // explicit button so the user isn't stuck looking at a red error.
  const oeuvreNotEnabled = isOeuvreNotEnabledError(
    (artworksQuery.error as unknown) ?? (transfersQuery.error as unknown),
  );
  if (oeuvreNotEnabled) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow" style={{ paddingTop: 48 }}>
          <h1 className="oeuvre-wordmark">Welcome to Oeuvre</h1>
          <p className="muted" style={{ margin: "0 0 28px" }}>
            One click adds self-custody to your account. It&rsquo;s free and
            doesn&rsquo;t change anything else about your GalleryZone login.
          </p>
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

  return (
    <>
      <SiteHeader />
      <main className="container-wide" style={{ paddingTop: 36 }}>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 20,
            marginBottom: 28,
          }}
        >
          <div>
            <h1 className="oeuvre-wordmark" style={{ margin: 0 }}>
              My collection
            </h1>
            <p className="muted" style={{ margin: "6px 0 0" }}>
              {artworks.length === 0
                ? "Register your first piece to get started."
                : `${artworks.length} ${artworks.length === 1 ? "piece" : "pieces"} in your custody.`}
            </p>
          </div>
          <Link href="/oeuvre/new" className="btn btn-primary">
            Add artwork
          </Link>
        </div>

        {incomingPending.length > 0 && (
          <div
            className="card"
            style={{
              borderColor: "var(--gold)",
              background: "rgba(201, 164, 107, 0.07)",
              marginBottom: 20,
            }}
          >
            <h3 style={{ margin: 0, color: "var(--gold-bright)" }}>
              {incomingPending.length} transfer
              {incomingPending.length === 1 ? "" : "s"} waiting for your decision
            </h3>
            <p className="muted" style={{ margin: "8px 0 14px", fontSize: 14 }}>
              Review each incoming transfer to accept or reject.
            </p>
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
              {incomingPending.map((t) => (
                <li
                  key={t.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <p style={{ margin: 0 }}>{t.artworkTitle}</p>
                    <p className="muted" style={{ fontSize: 13, margin: "2px 0 0" }}>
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

        {outgoingPending.length > 0 && (
          <div className="card" style={{ marginBottom: 20 }}>
            <p style={{ margin: 0, fontSize: 14 }}>
              <span className="muted">You&rsquo;ve sent</span>{" "}
              <strong>{outgoingPending.length}</strong>{" "}
              <span className="muted">
                pending transfer{outgoingPending.length === 1 ? "" : "s"}. They expire 30 days
                after you sent them.
              </span>
            </p>
          </div>
        )}

        {artworksQuery.isPending ? (
          <p className="muted">Loading your collection…</p>
        ) : artworks.length === 0 ? (
          <div
            className="card"
            style={{ textAlign: "center", padding: 56 }}
          >
            <p style={{ margin: "0 0 10px", fontSize: 18 }}>No pieces yet.</p>
            <p className="muted" style={{ margin: "0 0 20px", fontSize: 14 }}>
              Add the first piece from your collection to create its passport.
            </p>
            <Link href="/oeuvre/new" className="btn btn-primary">
              Add artwork
            </Link>
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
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
    <Link
      href={`/oeuvre/${encodeURIComponent(artwork.id)}`}
      className="card"
      style={{
        textDecoration: "none",
        color: "inherit",
        padding: 0,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        transition: "border-color 120ms, transform 120ms",
      }}
    >
      <div
        style={{
          position: "relative",
          aspectRatio: "1 / 1",
          background: "#1a1613",
        }}
      >
        {coverUrl ? (
          <Image
            src={coverUrl}
            alt={artwork.title}
            fill
            sizes="(max-width: 600px) 90vw, 240px"
            style={{ objectFit: "cover" }}
            unoptimized
          />
        ) : (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--muted)",
              fontSize: 13,
            }}
          >
            No photos yet
          </div>
        )}
        {artwork.hasNfc && (
          <span
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              background: "rgba(0, 0, 0, 0.6)",
              border: "1px solid var(--gold)",
              color: "var(--gold-bright)",
              padding: "3px 8px",
              borderRadius: 4,
              fontSize: 10,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            NFC
          </span>
        )}
      </div>
      <div style={{ padding: 14 }}>
        <p
          style={{
            margin: 0,
            fontWeight: 500,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {artwork.title}
        </p>
        <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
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
  const days = Math.max(0, Math.ceil((then - Date.now()) / 86_400_000));
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}

/** Is this transfer one I sent (i.e. am I the fromUserId)? Checking by
 *  looking up whether the artwork is still in my collection — if so,
 *  and the transfer references it, I'm the sender. Cheap approximation
 *  that avoids a second /me round-trip. */
function isSentByMe(t: OeuvreTransfer, myArtworks: OeuvreArtwork[]): boolean {
  return myArtworks.some((a) => a.id === t.artworkId && a.ownerId === t.fromUserId);
}

function isOeuvreNotEnabledError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === "oeuvre_not_enabled" || error.status === 400;
  }
  // Older axios shape with the raw response body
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
        className="btn btn-primary"
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
        style={{ width: "100%" }}
      >
        {mutation.isPending ? "Enabling…" : "Enable Oeuvre on this account"}
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}
