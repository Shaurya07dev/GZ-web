"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { API_URL } from "@/lib/api";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { oeuvreService } from "@/lib/oeuvre-service";
import { openRazorpayCheckout } from "@/lib/razorpay-checkout";

// Artwork registration fee — the ₹100 + 18% GST (or $5 equivalent)
// the owner pays to list a new piece under Oeuvre. Mirrors the
// transfer-fee pay page (same createFeeIntent / openRazorpayCheckout /
// verifyFee dance) but against the artwork, not a transfer. Gate is
// enforced server-side at submitOeuvreArtworkForReview — without this
// payment, the piece can't leave draft state.
//
// After a successful capture, the tax invoice is available at
// /v2/oeuvre/artworks/:id/fee-invoice.pdf (stamped on first download,
// immutable after). That link surfaces on the success screen + on the
// artwork detail page.
export default function ArtworkRegistrationFeePayPage(props: {
  params: Promise<{ artworkId: string }>;
}) {
  const { artworkId } = use(props.params);
  const { ready } = useRequireAuth();
  const { user } = useAuthState();
  const router = useRouter();
  const qc = useQueryClient();

  const [state, setState] = useState<"idle" | "opening" | "verifying" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const artworkQ = useQuery({
    queryKey: ["oeuvre-artwork", artworkId],
    queryFn: () => oeuvreService.getArtwork(artworkId),
    enabled: ready,
  });

  const intentQ = useQuery({
    queryKey: ["oeuvre-artwork-fee-intent", artworkId],
    queryFn: () => oeuvreService.createFeeIntent(artworkId),
    // Same idempotency reasoning as the transfer-fee page: don't hit
    // the gateway for a piece that's already paid.
    enabled: ready && artworkQ.data?.feeStatus !== "paid",
  });

  const pay = useMutation({
    mutationFn: async () => {
      const intent = intentQ.data;
      if (!intent) throw new Error("Fee details are still loading.");
      setState("opening");
      const result = await openRazorpayCheckout({
        keyId: intent.razorpayKeyId,
        orderId: intent.razorpayOrderId,
        amountPaise: intent.amountPaise,
        currency: "INR",
        description: `Oeuvre registration — ${artworkQ.data?.title ?? "artwork"}`,
        prefill: {
          name: user?.displayName ?? undefined,
          email: user?.email ?? undefined,
        },
      });
      setState("verifying");
      await oeuvreService.verifyFee(artworkId, {
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-artwork", artworkId] });
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      setState("done");
    },
    onError: (err: Error) => {
      setError(err.message);
      setState("idle");
    },
  });

  if (!ready) return null;

  const artwork = artworkQ.data;
  const invoiceUrl = `${API_URL}/v2/oeuvre/artworks/${encodeURIComponent(artworkId)}/fee-invoice.pdf`;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`} className="back-link">
          ← Back to piece
        </Link>

        <div className="page-intro">
          <p className="eyebrow">Register this piece</p>
          <h1 className="wordmark">One-time registration fee</h1>
          {artwork && (
            <p className="page-intro-sub">
              Registering <strong className="accent">{artwork.title}</strong>
            </p>
          )}
        </div>

        {artwork?.feeStatus === "paid" || state === "done" ? (
          <AlreadyPaid artworkId={artworkId} invoiceUrl={invoiceUrl} />
        ) : (
          <div className="card">
            <p className="payee-hint">
              GalleryZone issues a permanent passport + NFC slot for every
              registered piece. The registration fee is a one-time charge;
              you&rsquo;ll get a GST tax invoice the moment it clears.
            </p>

            {intentQ.isLoading && <p className="muted">Loading fee details…</p>}
            {intentQ.data && (
              <>
                <div className="fee-breakdown mt-4">
                  <Row label="Registration fee" paise={intentQ.data.amountPaise} bold />
                  <p className="hint mt-2">
                    Includes 18% GST. You&rsquo;ll receive a tax invoice in
                    the series GZO-R-… after payment.
                  </p>
                </div>
                {error && <p className="error">{error}</p>}
                <button
                  type="button"
                  className="btn btn-primary btn-block btn-lg mt-4"
                  onClick={() => {
                    setError(null);
                    pay.mutate();
                  }}
                  disabled={state !== "idle" || !intentQ.data}
                >
                  {state === "opening"
                    ? "Opening Razorpay…"
                    : state === "verifying"
                    ? "Verifying payment…"
                    : `Pay ${intentQ.data.displayAmount}`}
                </button>
                <p className="hint mt-3">
                  Once paid, you can submit the piece for admin review and
                  link an NFC tag.
                </p>
              </>
            )}
            {intentQ.isError && (
              <p className="error">
                {(intentQ.error as Error).message ?? "Could not start the payment."}
              </p>
            )}
          </div>
        )}
      </main>
    </>
  );
}

function AlreadyPaid({
  artworkId,
  invoiceUrl,
}: {
  artworkId: string;
  invoiceUrl: string;
}) {
  return (
    <div className="card card-highlight">
      <p className="eyebrow">Registration fee paid</p>
      <p>
        The piece is now eligible to be submitted for review and to have an
        NFC tag linked. Your tax invoice is ready.
      </p>
      <div className="get-the-app-actions mt-3">
        <Link
          href={`/oeuvre/${encodeURIComponent(artworkId)}`}
          className="btn btn-primary"
        >
          View piece
        </Link>
        <a
          href={invoiceUrl}
          className="btn btn-ghost"
          target="_blank"
          rel="noreferrer"
        >
          Download tax invoice
        </a>
      </div>
    </div>
  );
}

function Row({ label, paise, bold }: { label: string; paise: number; bold?: boolean }) {
  return (
    <div className={`fee-row ${bold ? "fee-row-strong" : ""}`}>
      <span>{label}</span>
      <span>
        ₹{(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>
    </div>
  );
}
