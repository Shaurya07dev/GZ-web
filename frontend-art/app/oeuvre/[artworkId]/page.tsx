"use client";

import Link from "next/link";
import Image from "next/image";
import { use, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { ApiError } from "@/lib/api";
import {
  oeuvrePhotoUrl,
  oeuvreService,
  type OeuvreArtwork,
} from "@/lib/oeuvre-service";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB — matches the backend zod cap
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export default function ArtworkDetailPage(props: { params: Promise<{ artworkId: string }> }) {
  const { artworkId } = use(props.params);
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["oeuvre-artwork", artworkId],
    queryFn: () => oeuvreService.getArtwork(artworkId),
    enabled: ready,
  });

  const deleteMutation = useMutation({
    mutationFn: () => oeuvreService.deleteArtwork(artworkId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      router.push("/oeuvre");
    },
  });

  if (!ready) return null;

  if (query.isPending) {
    return (
      <>
        <SiteHeader />
        <main className="container-wide" style={{ paddingTop: 36 }}>
          <p className="muted">Loading…</p>
        </main>
      </>
    );
  }
  if (query.isError || !query.data) {
    return (
      <>
        <SiteHeader />
        <main className="container-wide" style={{ paddingTop: 36 }}>
          <p className="error">
            {query.error instanceof Error ? query.error.message : "Not found"}
          </p>
          <Link href="/oeuvre" className="btn">
            Back to collection
          </Link>
        </main>
      </>
    );
  }

  const artwork = query.data;

  return (
    <>
      <SiteHeader />
      <main className="container-wide" style={{ paddingTop: 36 }}>
        <p className="muted" style={{ marginTop: 0, marginBottom: 8, fontSize: 13 }}>
          <Link href="/oeuvre">← Back to collection</Link>
        </p>

        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 20,
            marginBottom: 24,
          }}
        >
          <div>
            <h1 className="oeuvre-wordmark" style={{ margin: 0 }}>
              {artwork.title}
            </h1>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Passport{" "}
              <code
                style={{
                  background: "var(--bg-elev)",
                  padding: "2px 6px",
                  borderRadius: 4,
                  fontSize: 12,
                }}
              >
                {artwork.passportId.slice(0, 10)}…
              </code>
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <a
              className="btn"
              href={`/verify/oeuvre/${encodeURIComponent(artwork.passportId)}`}
              target="_blank"
              rel="noreferrer"
            >
              View public passport
            </a>
          </div>
        </header>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)",
            gap: 24,
          }}
        >
          <PhotoSection artwork={artwork} />
          <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <MetadataCard artwork={artwork} />
            <NfcCard artwork={artwork} />
            <TransferCard artwork={artwork} />
            {!artwork.hasNfc && (
              <button
                className="btn"
                onClick={() => {
                  if (
                    confirm(
                      `Delete "${artwork.title}"? The passport and all photos go with it. This can't be undone.`,
                    )
                  ) {
                    deleteMutation.mutate();
                  }
                }}
                disabled={deleteMutation.isPending}
                style={{ color: "var(--destructive)", borderColor: "var(--destructive)" }}
              >
                {deleteMutation.isPending ? "Deleting…" : "Delete piece"}
              </button>
            )}
            {deleteMutation.isError && (
              <p className="error">
                {deleteMutation.error instanceof Error
                  ? deleteMutation.error.message
                  : "Delete failed"}
              </p>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}

// --- Photo section ------------------------------------------------------

function PhotoSection({ artwork }: { artwork: OeuvreArtwork }) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    if (!ALLOWED_TYPES.includes(file.type as (typeof ALLOWED_TYPES)[number])) {
      setError("Use a JPG, PNG or WEBP image.");
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError(`Photo is too big (${(file.size / 1024 / 1024).toFixed(1)} MB). Keep it under 10 MB.`);
      return;
    }
    if (artwork.photoPaths.length >= 8) {
      setError("You've reached the 8-photo limit for this piece.");
      return;
    }
    setUploading(true);
    try {
      const { key, uploadUrl, headers } = await oeuvreService.photoUploadUrl(artwork.id, {
        contentType: file.type as (typeof ALLOWED_TYPES)[number],
        contentLength: file.size,
      });
      const put = await fetch(uploadUrl, {
        method: "PUT",
        headers,
        body: file,
      });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      await oeuvreService.confirmPhoto(artwork.id, key);
      await qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artwork.id] });
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  const photoLocked = artwork.hasNfc; // for now, keep add-photos allowed even post-NFC; hide if you want to lock

  return (
    <section>
      {artwork.photoPaths.length === 0 ? (
        <div
          className="card"
          style={{
            aspectRatio: "4 / 3",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--muted)",
          }}
        >
          No photos yet
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
            gap: 8,
          }}
        >
          {artwork.photoPaths.map((p, i) => (
            <div
              key={p}
              style={{
                position: "relative",
                aspectRatio: "1 / 1",
                background: "#1a1613",
                borderRadius: 8,
                overflow: "hidden",
              }}
            >
              <Image
                src={oeuvrePhotoUrl(p)}
                alt={`${artwork.title} — photo ${i + 1}`}
                fill
                sizes="180px"
                style={{ objectFit: "cover" }}
                unoptimized
              />
            </div>
          ))}
        </div>
      )}

      <div className="spacer-16" />

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />

      <button
        className="btn"
        disabled={uploading || artwork.photoPaths.length >= 8}
        onClick={() => inputRef.current?.click()}
      >
        {uploading
          ? "Uploading…"
          : artwork.photoPaths.length >= 8
          ? "Maximum 8 photos"
          : "Add a photo"}
      </button>
      {error && <p className="error">{error}</p>}
      {photoLocked && (
        <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
          Photos remain editable after NFC link; metadata does not.
        </p>
      )}
    </section>
  );
}

// --- Metadata card ------------------------------------------------------

function MetadataCard({ artwork }: { artwork: OeuvreArtwork }) {
  return (
    <div className="card">
      <h3 style={{ margin: "0 0 10px" }}>Details</h3>
      <dl style={{ margin: 0, display: "grid", gap: 10 }}>
        <Row label="Art form" value={formatArtForm(artwork.artForm)} />
        {artwork.medium && <Row label="Medium" value={artwork.medium} />}
        {artwork.dimensions && <Row label="Dimensions" value={artwork.dimensions} />}
        {artwork.weightKg && <Row label="Weight" value={`${artwork.weightKg} kg`} />}
        <Row label="Added" value={formatDate(artwork.createdAt)} />
      </dl>
      {artwork.description && (
        <>
          <div className="spacer-16" />
          <h4 className="muted" style={{ margin: "0 0 6px", fontSize: 12, letterSpacing: "0.1em", textTransform: "uppercase" }}>
            About this piece
          </h4>
          <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 14 }}>
            {artwork.description}
          </p>
        </>
      )}
      {artwork.hasNfc && (
        <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>
          Edits locked — the NFC tag is linked. Contact support to unlink if the
          piece&rsquo;s details need to change.
        </p>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
      <dt className="muted" style={{ fontSize: 13 }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 13, textAlign: "right" }}>{value}</dd>
    </div>
  );
}

// --- NFC card -----------------------------------------------------------

function NfcCard({ artwork }: { artwork: OeuvreArtwork }) {
  return (
    <div className="card">
      <h3 style={{ margin: "0 0 10px" }}>NFC tag</h3>
      {artwork.hasNfc ? (
        <>
          <p style={{ margin: 0, color: "var(--gold-bright)" }}>Linked ✓</p>
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            Scanning the tag resolves to this piece&rsquo;s public passport.
          </p>
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: "0 0 10px", fontSize: 14 }}>
            Pair an NTAG 215 chip to this piece so a scan resolves to its
            passport. Needs Android Chrome for the one-tap write.
          </p>
          <Link
            href={`/oeuvre/${encodeURIComponent(artwork.id)}/link-nfc`}
            className="btn"
          >
            Link a tag
          </Link>
        </>
      )}
    </div>
  );
}

// --- Transfer card ------------------------------------------------------

function TransferCard({ artwork }: { artwork: OeuvreArtwork }) {
  return (
    <div className="card">
      <h3 style={{ margin: "0 0 10px" }}>Transfer ownership</h3>
      <p className="muted" style={{ margin: "0 0 10px", fontSize: 14 }}>
        Sell, lend or gift the piece. The new owner accepts in their own Oeuvre
        account; the chain of custody updates on the public passport.
      </p>
      <Link
        href={`/oeuvre/${encodeURIComponent(artwork.id)}/transfer`}
        className="btn"
      >
        Initiate transfer
      </Link>
    </div>
  );
}

// --- helpers ------------------------------------------------------------

function formatArtForm(a: string): string {
  const words = a.replace(/_/g, " ").split(" ");
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
