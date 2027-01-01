"use client";

import Link from "next/link";
import Image from "next/image";
import { use, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { API_URL, ApiError } from "@/lib/api";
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

        <header className="page-head artwork-head">
          <div>
            <p className="eyebrow">
              {capitalize(artwork.artForm.replace("_", " "))}
              {artwork.medium && ` · ${artwork.medium}`}
              {artwork.yearCreated ? ` · ${artwork.yearCreated}` : ""}
            </p>
            <h1 className="wordmark">{artwork.title}</h1>
            {artwork.artistName && (
              <p className="mt-2">
                <span className="muted">by</span>{" "}
                <strong className="accent">{artwork.artistName}</strong>
              </p>
            )}
            <p className="mt-2" style={{ fontSize: "1.1rem", fontWeight: 500 }}>
              <span className="accent">
                {artwork.pricePaise != null && artwork.pricePaise > 0
                  ? `₹${(artwork.pricePaise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
                  : "Price on request"}
              </span>
            </p>
            <p className="muted mt-2 passport-id-line">
              {artwork.productCode && (
                <>
                  <code className="code-chip">{artwork.productCode}</code>
                  {" · "}
                </>
              )}
              Passport <code className="code-chip">{artwork.passportId.slice(0, 12)}…</code>
              {artwork.isCommission && (
                <span className="badge badge-gold badge-sm">Commissioned</span>
              )}
            </p>
          </div>
          <div className="page-head-actions">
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

        <div className="artwork-grid">
          <PhotoSection artwork={artwork} />
          <aside className="artwork-aside">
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
      <div className="card status-banner status-banner--approved">
        <p className="eyebrow">Approved</p>
        <h3>Your piece is live on Oeuvre</h3>
        <p>
          The public passport is viewable. You can now link an NTAG 213 chip so
          a tap on the artwork opens its passport.
        </p>
      </div>
    );
  }

  if (status === "submitted") {
    return (
      <div className="card status-banner status-banner--review">
        <p className="eyebrow">In review</p>
        <h3>Waiting for admin approval</h3>
        <p>
          We&rsquo;ll email you the moment the piece is approved — usually
          within a business day. Metadata is locked while under review.
        </p>
      </div>
    );
  }

  if (status === "rejected") {
    return (
      <div className="card status-banner status-banner--rejected">
        <p className="eyebrow">Changes needed</p>
        <h3>Admin asked for a change</h3>
        {artwork.rejectReason && (
          <p className="reject-reason">
            <span className="muted">Reason: </span>
            <strong className="accent">{artwork.rejectReason}</strong>
          </p>
        )}
        <p>Edit the details or photos below, then resubmit.</p>
        <button
          className="btn btn-primary mt-3"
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
    <div className="card status-banner status-banner--review">
      <p className="eyebrow">Draft</p>
      <h3>{feePaid ? "Ready when you are" : "Two small steps before review"}</h3>
      <p className="mb-3">
        Pay the one-time registration fee, then submit for review. Approval
        unlocks NFC link + public passport.
      </p>

      <div className="steps-strip">
        <FeeStep paid={feePaid} artworkId={artwork.id} />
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

function FeeStep({ paid, artworkId }: { paid: boolean; artworkId: string }) {
  const invoiceUrl = `${API_URL}/v2/oeuvre/artworks/${encodeURIComponent(artworkId)}/fee-invoice.pdf`;
  return (
    <div className="step-row">
      <span className={`step-marker ${paid ? "step-marker--done" : ""}`}>
        {paid ? "✓" : "1"}
      </span>
      <div className="step-body">
        <p className="step-title">Registration fee {paid ? "paid" : "pending"}</p>
        <p className="step-sub">
          ₹100 + 18% GST in India · $5 for RoW · one-time, per piece
        </p>
        {paid && (
          <a
            href={invoiceUrl}
            className="step-link"
            target="_blank"
            rel="noreferrer"
          >
            Download tax invoice →
          </a>
        )}
      </div>
    </div>
  );
}

function InfoStep({ ok, missing }: { ok: boolean; missing: string[] }) {
  return (
    <div className="step-row">
      <span className={`step-marker ${ok ? "step-marker--done" : ""}`}>
        {ok ? "✓" : "2"}
      </span>
      <div className="step-body">
        <p className="step-title">Details {ok ? "ready" : "missing"}</p>
        <p className="step-sub">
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
    <section className="stack-4">
      {artwork.photoPaths.length === 0 ? (
        <div className="empty photo-empty-state">
          <h3 className="wordmark">Add photos</h3>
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
          <div className="photo-grid">
            {artwork.photoPaths.map((p, i) => (
              <div key={p} className="photo-tile">
                <Image
                  src={oeuvrePhotoUrl(p)}
                  alt={`${artwork.title} — photo ${i + 1}`}
                  fill
                  sizes="180px"
                  className="photo-tile-img"
                  unoptimized
                />
                {i === 0 && <span className="photo-tile-cover-badge">Cover</span>}
              </div>
            ))}
          </div>
          <button
            className="btn self-start"
            disabled={uploading || artwork.photoPaths.length >= 8}
            onClick={() => inputRef.current?.click()}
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
        className="visually-hidden"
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
      <h3 className="card-h2">Details</h3>
      <dl className="def-list def-list-flush">
        <Row label="Category" value={capitalize(artwork.artForm.replace("_", " "))} />
        {artwork.medium && <Row label="Medium" value={artwork.medium} />}
        {artwork.artworkType && <Row label="Type" value={artwork.artworkType} />}
        {artwork.dimensions && <Row label="Dimensions" value={artwork.dimensions} />}
        {artwork.yearCreated && <Row label="Year" value={String(artwork.yearCreated)} />}
        {artwork.acquiredNote && <Row label="Acquired" value={artwork.acquiredNote} />}
        {artwork.weightKg && <Row label="Weight" value={`${artwork.weightKg} kg`} />}
        <Row label="Added" value={formatDate(artwork.createdAt)} />
      </dl>
      {artwork.description && (
        <>
          <div className="rule" />
          <p className="eyebrow mb-2">About this piece</p>
          <p className="description-body">{artwork.description}</p>
        </>
      )}
      {artwork.hasNfc && (
        <p className="hint mt-4">
          Metadata is locked — the NFC tag is linked. Contact support to unlink
          if details need to change.
        </p>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="def-list-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

// --- NFC card -----------------------------------------------------------

function NfcCard({ artwork }: { artwork: OeuvreArtwork }) {
  const isApproved = artwork.reviewStatus === "approved";
  return (
    <div className="card card-tight">
      <h3 className="card-h2">NFC tag</h3>
      {artwork.hasNfc ? (
        <>
          <span className="badge badge-success">Linked</span>
          <p className="payee-hint mt-3">
            Scanning the tag resolves to this piece&rsquo;s public passport.
          </p>
        </>
      ) : isApproved ? (
        <>
          <p className="payee-hint">
            Pair an NTAG 213 chip so a scan resolves to this piece&rsquo;s
            passport. Android Chrome needed for the one-tap write.
          </p>
          <Link
            href={`/oeuvre/${encodeURIComponent(artwork.id)}/link-nfc`}
            className="btn btn-block mt-4"
          >
            Link a tag
          </Link>
        </>
      ) : (
        <>
          <span className="badge badge-muted">Locked</span>
          <p className="payee-hint mt-3">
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
      <h3 className="card-h2">Transfer ownership</h3>
      <p className="payee-hint">
        Sell, lend, or gift the piece. The new owner accepts in their Oeuvre
        account; the chain updates on the public passport.
      </p>
      <Link
        href={`/oeuvre/${encodeURIComponent(artwork.id)}/transfer`}
        className="btn btn-block mt-4"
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
