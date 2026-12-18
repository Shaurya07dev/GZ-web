"use client";

import Link from "next/link";
import Image from "next/image";
import { use, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { ApiError } from "@/lib/api";
import { openRazorpayCheckout } from "@/lib/razorpay-checkout";
import {
  oeuvrePhotoUrl,
  oeuvreService,
  type OeuvreArtwork,
  type OeuvreReviewStatus,
} from "@/lib/oeuvre-service";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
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
        <main className="container-wide">
          <p className="muted">Loading…</p>
        </main>
      </>
    );
  }
  if (query.isError || !query.data) {
    return (
      <>
        <SiteHeader />
        <main className="container-wide">
          <p className="error">
            {query.error instanceof Error ? query.error.message : "Not found"}
          </p>
          <Link href="/oeuvre" className="btn">Back to collection</Link>
        </main>
      </>
    );
  }

  const artwork = query.data;
  const isApproved = artwork.reviewStatus === "approved";

  return (
    <>
      <SiteHeader />
      <main className="container-wide">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>

        <header className="page-head">
          <div>
            <p className="eyebrow" style={{ marginBottom: 8 }}>
              {capitalize(artwork.artForm.replace("_", " "))}
              {artwork.medium && ` · ${artwork.medium}`}
              {artwork.yearCreated ? ` · ${artwork.yearCreated}` : ""}
            </p>
            <h1 className="wordmark">{artwork.title}</h1>
            {artwork.artistName && (
              <p style={{ marginTop: 6 }}>
                <span className="muted">by</span>{" "}
                <strong style={{ color: "var(--fg)" }}>{artwork.artistName}</strong>
              </p>
            )}
            <p className="muted" style={{ marginTop: 6, fontSize: "0.85rem" }}>
              Passport{" "}
              <code
                style={{
                  background: "var(--bg-elev-2)",
                  padding: "2px 8px",
                  borderRadius: 6,
                  fontSize: "0.82rem",
                  color: "var(--fg-dim)",
                }}
              >
                {artwork.passportId.slice(0, 12)}…
              </code>
              {artwork.isCommission && (
                <span className="badge badge-gold" style={{ marginLeft: 10, fontSize: "0.65rem" }}>
                  Commissioned
                </span>
              )}
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {isApproved && (
              <a
                className="btn"
                href={`/verify/oeuvre/${encodeURIComponent(artwork.passportId)}`}
                target="_blank"
                rel="noreferrer"
              >
                View public passport ↗
              </a>
            )}
          </div>
        </header>

        <ReviewStatusBanner artwork={artwork} />

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.4fr) minmax(280px, 1fr)",
            gap: "var(--sp-6)",
            alignItems: "flex-start",
            marginTop: "var(--sp-5)",
          }}
        >
          <PhotoSection artwork={artwork} />
          <aside className="flex-col gap-4">
            <MetadataCard artwork={artwork} />
            <NfcCard artwork={artwork} />
            {isApproved && <TransferCard artwork={artwork} />}
            {!artwork.hasNfc && (
              <>
                <button
                  className="btn btn-destructive btn-block"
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
                >
                  {deleteMutation.isPending ? "Deleting…" : "Delete piece"}
                </button>
                {deleteMutation.isError && (
                  <p className="error">
                    {deleteMutation.error instanceof Error
                      ? deleteMutation.error.message
                      : "Delete failed"}
                  </p>
                )}
              </>
            )}
          </aside>
        </div>
      </main>
      <style jsx>{`
        @media (max-width: 860px) {
          main > div[style*="grid-template-columns"] {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </>
  );
}

// --- Review status banner ------------------------------------------------

function ReviewStatusBanner({ artwork }: { artwork: OeuvreArtwork }) {
  const qc = useQueryClient();
  const submit = useMutation({
    mutationFn: () => oeuvreService.submitForReview(artwork.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artwork.id] }),
  });
  const status: OeuvreReviewStatus = artwork.reviewStatus;
  const photoCount = artwork.photoPaths.length;

  if (status === "approved") {
    return (
      <div className="card card-highlight" style={{ marginTop: "var(--sp-4)" }}>
        <p className="eyebrow">Approved</p>
        <h3 style={{ margin: "6px 0 4px", color: "var(--gold-bright)" }}>
          Your piece is live on Oeuvre
        </h3>
        <p className="muted" style={{ fontSize: "0.9rem", margin: 0 }}>
          The public passport is viewable. You can now link an NTAG 213 chip so
          a tap on the artwork opens its passport.
        </p>
      </div>
    );
  }

  if (status === "submitted") {
    return (
      <div className="card card-warning" style={{ marginTop: "var(--sp-4)" }}>
        <p className="eyebrow">In review</p>
        <h3 style={{ margin: "6px 0 4px" }}>Waiting for admin approval</h3>
        <p className="muted" style={{ fontSize: "0.9rem", margin: 0 }}>
          We&rsquo;ll email you the moment the piece is approved — usually
          within a business day. Metadata is locked while under review.
        </p>
      </div>
    );
  }

  if (status === "rejected") {
    return (
      <div
        className="card"
        style={{
          marginTop: "var(--sp-4)",
          borderColor: "var(--destructive)",
          background: "var(--destructive-soft)",
        }}
      >
        <p className="eyebrow" style={{ color: "var(--destructive)" }}>Changes needed</p>
        <h3 style={{ margin: "6px 0 4px" }}>Admin asked for a change</h3>
        {artwork.rejectReason && (
          <p style={{ margin: "8px 0 var(--sp-3)", fontSize: "0.92rem" }}>
            <span className="muted">Reason: </span>
            <strong style={{ color: "var(--fg)" }}>{artwork.rejectReason}</strong>
          </p>
        )}
        <p className="muted" style={{ fontSize: "0.88rem", margin: "0 0 var(--sp-3)" }}>
          Edit the details or photos below, then resubmit.
        </p>
        <button
          className="btn btn-primary"
          onClick={() => submit.mutate()}
          disabled={submit.isPending}
        >
          {submit.isPending ? "Resubmitting…" : "Resubmit for review"}
        </button>
        {submit.isError && (
          <p className="error">
            {submit.error instanceof Error ? submit.error.message : "Couldn't submit"}
          </p>
        )}
      </div>
    );
  }

  // Draft — gate submission on fee + form completeness.
  return <DraftBanner artwork={artwork} photoCount={photoCount} submit={submit} />;
}

// --- Draft banner (handles fee + submit) --------------------------------

function DraftBanner({
  artwork,
  photoCount,
  submit,
}: {
  artwork: OeuvreArtwork;
  photoCount: number;
  submit: ReturnType<typeof useMutation<OeuvreArtwork, Error, void, unknown>>;
}) {
  const qc = useQueryClient();
  const { user } = useAuthState();
  const [payState, setPayState] = useState<"idle" | "opening" | "verifying">("idle");
  const [payError, setPayError] = useState<string | null>(null);

  const infoComplete =
    artwork.title.trim().length > 0 && artwork.artistName.trim().length > 0 && photoCount >= 1;
  const missing: string[] = [];
  if (!artwork.title.trim()) missing.push("title");
  if (!artwork.artistName.trim()) missing.push("artist name");
  if (photoCount < 1) missing.push("at least one photo");
  const feePaid = artwork.feeStatus === "paid";

  async function payNow() {
    if (payState !== "idle") return;
    setPayError(null);
    setPayState("opening");
    try {
      const intent = await oeuvreService.createFeeIntent(artwork.id);
      const result = await openRazorpayCheckout({
        keyId: intent.razorpayKeyId,
        orderId: intent.razorpayOrderId,
        amountPaise: intent.amountPaise,
        currency: "INR",
        description: `Oeuvre registration — ${artwork.title}`,
        prefill: {
          name: user?.displayName ?? undefined,
          email: user?.email ?? undefined,
        },
      });
      setPayState("verifying");
      await oeuvreService.verifyFee(artwork.id, {
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      });
      await qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artwork.id] });
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "Payment failed");
    } finally {
      setPayState("idle");
    }
  }

  return (
    <div className="card card-warning" style={{ marginTop: "var(--sp-4)" }}>
      <p className="eyebrow">Draft</p>
      <h3 style={{ margin: "6px 0 4px" }}>
        {feePaid ? "Ready when you are" : "Two small steps before review"}
      </h3>
      <p className="muted" style={{ fontSize: "0.9rem", margin: "0 0 var(--sp-3)" }}>
        Pay the one-time registration fee, then submit for review. Approval
        unlocks NFC link + public passport.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", margin: "0 0 var(--sp-3)" }}>
        <FeeStep paid={feePaid} />
        <InfoStep ok={infoComplete} missing={missing} />
      </div>

      {!feePaid ? (
        <button
          className="btn btn-primary"
          onClick={payNow}
          disabled={payState !== "idle"}
        >
          {payState === "opening"
            ? "Opening checkout…"
            : payState === "verifying"
            ? "Confirming payment…"
            : "Pay registration fee"}
        </button>
      ) : (
        <button
          className="btn btn-primary"
          onClick={() => submit.mutate()}
          disabled={!infoComplete || submit.isPending}
        >
          {submit.isPending ? "Submitting…" : "Submit for review"}
        </button>
      )}

      {payError && <p className="error">{payError}</p>}
      {submit.isError && (
        <p className="error">
          {submit.error instanceof Error ? submit.error.message : "Couldn't submit"}
        </p>
      )}
    </div>
  );
}

function FeeStep({ paid }: { paid: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--sp-3)",
        padding: "var(--sp-2) var(--sp-3)",
        background: "var(--bg-elev-2)",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border)",
      }}
    >
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 22,
          height: 22,
          borderRadius: "50%",
          border: paid ? "none" : "1px solid var(--muted-soft)",
          background: paid ? "var(--success)" : "transparent",
          color: paid ? "#0a0807" : "var(--muted)",
          fontSize: "0.75rem",
          fontWeight: 700,
        }}
      >
        {paid ? "✓" : "1"}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 500 }}>
          Registration fee {paid ? "paid" : "pending"}
        </p>
        <p className="muted" style={{ margin: 0, fontSize: "0.78rem" }}>
          ₹100 + 18% GST in India · $5 for RoW · one-time, per piece
        </p>
      </div>
    </div>
  );
}

function InfoStep({ ok, missing }: { ok: boolean; missing: string[] }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--sp-3)",
        padding: "var(--sp-2) var(--sp-3)",
        background: "var(--bg-elev-2)",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border)",
      }}
    >
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 22,
          height: 22,
          borderRadius: "50%",
          border: ok ? "none" : "1px solid var(--muted-soft)",
          background: ok ? "var(--success)" : "transparent",
          color: ok ? "#0a0807" : "var(--muted)",
          fontSize: "0.75rem",
          fontWeight: 700,
        }}
      >
        {ok ? "✓" : "2"}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 500 }}>
          Details {ok ? "ready" : "missing"}
        </p>
        <p className="muted" style={{ margin: 0, fontSize: "0.78rem" }}>
          {ok ? "Title, artist, and at least one photo." : `Still needed: ${missing.join(", ")}.`}
        </p>
      </div>
    </div>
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
      setError("Use a JPG, PNG, or WEBP image.");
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
      const put = await fetch(uploadUrl, { method: "PUT", headers, body: file });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      await oeuvreService.confirmPhoto(artwork.id, key);
      await qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artwork.id] });
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="flex-col gap-4">
      {artwork.photoPaths.length === 0 ? (
        <div
          className="empty"
          style={{ aspectRatio: "4 / 3", display: "flex", flexDirection: "column", justifyContent: "center" }}
        >
          <h3 className="wordmark" style={{ margin: 0 }}>Add photos</h3>
          <p>Up to eight. The first one becomes the cover on your passport.</p>
          <button
            className="btn btn-primary"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? "Uploading…" : "Choose a photo"}
          </button>
        </div>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              gap: "var(--sp-2)",
            }}
          >
            {artwork.photoPaths.map((p, i) => (
              <div
                key={p}
                style={{
                  position: "relative",
                  aspectRatio: "1 / 1",
                  background: "var(--bg-elev-2)",
                  borderRadius: "var(--radius-md)",
                  overflow: "hidden",
                  border: "1px solid var(--border)",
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
                {i === 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: 8,
                      left: 8,
                      padding: "2px 8px",
                      background: "rgba(0,0,0,0.65)",
                      color: "var(--gold-bright)",
                      fontSize: "0.68rem",
                      letterSpacing: "0.12em",
                      textTransform: "uppercase",
                      borderRadius: 4,
                    }}
                  >
                    Cover
                  </span>
                )}
              </div>
            ))}
          </div>
          <button
            className="btn"
            disabled={uploading || artwork.photoPaths.length >= 8}
            onClick={() => inputRef.current?.click()}
            style={{ alignSelf: "flex-start" }}
          >
            {uploading
              ? "Uploading…"
              : artwork.photoPaths.length >= 8
              ? "Maximum 8 photos reached"
              : "Add another photo"}
          </button>
        </>
      )}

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
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// --- Metadata card ------------------------------------------------------

function MetadataCard({ artwork }: { artwork: OeuvreArtwork }) {
  return (
    <div className="card card-tight">
      <h3 style={{ marginTop: 0 }}>Details</h3>
      <dl style={{ margin: 0, display: "grid", gap: "var(--sp-3)" }}>
        <Row label="Art form" value={capitalize(artwork.artForm.replace("_", " "))} />
        {artwork.medium && <Row label="Medium" value={artwork.medium} />}
        {artwork.dimensions && <Row label="Dimensions" value={artwork.dimensions} />}
        {artwork.yearCreated && <Row label="Year" value={String(artwork.yearCreated)} />}
        {artwork.acquiredNote && <Row label="Acquired" value={artwork.acquiredNote} />}
        {artwork.weightKg && <Row label="Weight" value={`${artwork.weightKg} kg`} />}
        <Row label="Added" value={formatDate(artwork.createdAt)} />
      </dl>
      {artwork.description && (
        <>
          <div className="rule" />
          <p className="eyebrow" style={{ marginBottom: 8 }}>About this piece</p>
          <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "0.92rem", color: "var(--fg-dim)" }}>
            {artwork.description}
          </p>
        </>
      )}
      {artwork.hasNfc && (
        <p className="hint" style={{ marginTop: "var(--sp-4)" }}>
          Metadata is locked — the NFC tag is linked. Contact support to unlink
          if details need to change.
        </p>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
      <dt className="muted text-sm">{label}</dt>
      <dd style={{ margin: 0, fontSize: "0.88rem", textAlign: "right" }}>{value}</dd>
    </div>
  );
}

// --- NFC card -----------------------------------------------------------

function NfcCard({ artwork }: { artwork: OeuvreArtwork }) {
  const isApproved = artwork.reviewStatus === "approved";
  return (
    <div className="card card-tight">
      <h3 style={{ marginTop: 0 }}>NFC tag</h3>
      {artwork.hasNfc ? (
        <>
          <span className="badge badge-success">Linked</span>
          <p className="muted" style={{ fontSize: "0.9rem", marginTop: "var(--sp-3)" }}>
            Scanning the tag resolves to this piece&rsquo;s public passport.
          </p>
        </>
      ) : isApproved ? (
        <>
          <p className="muted" style={{ marginTop: 0, fontSize: "0.9rem" }}>
            Pair an NTAG 213 chip so a scan resolves to this piece&rsquo;s
            passport. Android Chrome needed for the one-tap write.
          </p>
          <div className="sp-16" />
          <Link
            href={`/oeuvre/${encodeURIComponent(artwork.id)}/link-nfc`}
            className="btn btn-block"
          >
            Link a tag
          </Link>
        </>
      ) : (
        <>
          <span className="badge badge-muted">Locked</span>
          <p className="muted" style={{ marginTop: "var(--sp-3)", fontSize: "0.9rem" }}>
            NFC pairing unlocks after this piece is approved. Finish the
            details + photos above and submit for review.
          </p>
        </>
      )}
    </div>
  );
}

// --- Transfer card ------------------------------------------------------

function TransferCard({ artwork }: { artwork: OeuvreArtwork }) {
  return (
    <div className="card card-tight">
      <h3 style={{ marginTop: 0 }}>Transfer ownership</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: "0.9rem" }}>
        Sell, lend, or gift the piece. The new owner accepts in their Oeuvre
        account; the chain updates on the public passport.
      </p>
      <div className="sp-16" />
      <Link
        href={`/oeuvre/${encodeURIComponent(artwork.id)}/transfer`}
        className="btn btn-block"
      >
        Initiate transfer
      </Link>
    </div>
  );
}

// --- helpers ------------------------------------------------------------

function capitalize(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
