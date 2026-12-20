"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { oeuvreService } from "@/lib/oeuvre-service";
import { openRazorpayCheckout } from "@/lib/razorpay-checkout";

// The sender's 5% resale fee for an Oeuvre ownership transfer. Opens
// Razorpay; on capture, server-side verify re-reads the gateway and
// writes the OeuvreSettlement ledger row. Only then can the recipient
// accept — the whole point of the gate is that ownership never moves
// on an unpaid transfer.
export default function TransferFeePayPage(props: { params: Promise<{ transferId: string }> }) {
  const { transferId } = use(props.params);
  const { ready } = useRequireAuth();
  const { user } = useAuthState();
  const router = useRouter();
  const qc = useQueryClient();

  const [state, setState] = useState<"idle" | "opening" | "verifying">("idle");
  const [error, setError] = useState<string | null>(null);

  // listTransfers returns every transfer either side of the account; the
  // get-by-id endpoint isn't on the server for this role (list is small),
  // so filter here. If not visible to us, the server would already have
  // returned the transfer scoped — surfacing "not found" is the right UX.
  const transfersQ = useQuery({
    queryKey: ["oeuvre-transfers"],
    queryFn: () => oeuvreService.listTransfers(),
    enabled: ready,
  });
  const transfer = transfersQ.data?.transfers.find((t) => t.id === transferId);

  const intentQ = useQuery({
    queryKey: ["oeuvre-transfer-fee-intent", transferId],
    queryFn: () => oeuvreService.createTransferFeeIntent(transferId),
    // Intent creation is idempotent server-side; load it as soon as the
    // transfer is known to exist AND is still pending-and-unpaid so we
    // don't hit the gateway for nothing on an already-paid transfer.
    enabled: ready && !!transfer && transfer.status === "pending" && transfer.feeStatus !== "paid",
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
        description: `Oeuvre transfer fee — ${transfer?.artworkTitle ?? "artwork"}`,
        prefill: {
          name: user?.displayName ?? undefined,
          email: user?.email ?? undefined,
        },
      });
      setState("verifying");
      await oeuvreService.verifyTransferFee(transferId, {
        razorpayOrderId: result.razorpay_order_id,
        razorpayPaymentId: result.razorpay_payment_id,
        razorpaySignature: result.razorpay_signature,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      qc.invalidateQueries({ queryKey: ["oeuvre-transfer-fee-intent", transferId] });
      router.push(`/oeuvre/transfers/${encodeURIComponent(transferId)}`);
    },
    onError: (err: Error) => {
      setError(err.message);
      setState("idle");
    },
  });

  if (!ready) return null;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">
          ← Back to collection
        </Link>

        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Resale transfer</p>
          <h1 className="wordmark">Pay the 5% fee</h1>
          {transfer && (
            <p className="muted" style={{ marginTop: 6 }}>
              Transferring <strong style={{ color: "var(--fg)" }}>{transfer.artworkTitle}</strong>
            </p>
          )}
        </div>

        {!transfer && transfersQ.isSuccess ? (
          <div className="card">
            <p>This transfer isn&rsquo;t visible on your account.</p>
          </div>
        ) : transfer?.feeStatus === "paid" ? (
          <AlreadyPaid transferId={transferId} />
        ) : transfer?.status && transfer.status !== "pending" ? (
          <div className="card">
            <p>This transfer is {transfer.status} — the fee no longer applies.</p>
          </div>
        ) : (
          <div className="card">
            <p className="muted" style={{ marginTop: 0, fontSize: "0.92rem" }}>
              You, as the current owner, pay the transfer fee before the recipient can
              accept. 2% of the price goes back to you as the registered artist of this
              piece; 3% goes to GalleryZone.
            </p>

            {intentQ.isLoading && <p className="muted">Loading fee details…</p>}
            {intentQ.data && (
              <>
                <FeeBreakdown
                  givingPricePaise={intentQ.data.givingPricePaise}
                  feePaise={intentQ.data.amountPaise}
                  artistPaise={intentQ.data.artistRoyaltyPaise}
                  platformPaise={intentQ.data.platformFeePaise}
                />
                {error && <p className="error">{error}</p>}
                <button
                  type="button"
                  className="btn btn-primary btn-block btn-lg"
                  onClick={() => {
                    setError(null);
                    pay.mutate();
                  }}
                  disabled={state !== "idle" || !intentQ.data}
                  style={{ marginTop: "var(--sp-4)" }}
                >
                  {state === "opening"
                    ? "Opening Razorpay…"
                    : state === "verifying"
                    ? "Verifying payment…"
                    : `Pay ${intentQ.data.displayAmount}`}
                </button>
                <p className="hint" style={{ marginTop: "var(--sp-3)" }}>
                  The recipient will be notified to accept the moment Razorpay
                  confirms the capture.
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

function AlreadyPaid({ transferId }: { transferId: string }) {
  return (
    <div className="card">
      <p>
        Fee already paid. The recipient has been notified and can accept
        the transfer now.
      </p>
      <Link
        href={`/oeuvre/transfers/${encodeURIComponent(transferId)}`}
        className="btn btn-primary"
        style={{ marginTop: "var(--sp-3)" }}
      >
        View transfer
      </Link>
    </div>
  );
}

function FeeBreakdown({
  givingPricePaise,
  feePaise,
  artistPaise,
  platformPaise,
}: {
  givingPricePaise: number;
  feePaise: number;
  artistPaise: number;
  platformPaise: number;
}) {
  return (
    <div
      style={{
        background: "var(--bg-elev-2)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius-md)",
        padding: "var(--sp-4)",
        marginTop: "var(--sp-4)",
        fontSize: "0.92rem",
      }}
    >
      <Row label="Transfer price" paise={givingPricePaise} muted />
      <Row label="You pay (5%)" paise={feePaise} bold />
      <div style={{ height: 1, background: "var(--border)", margin: "8px 0" }} />
      <Row label="Artist royalty (2%)" paise={artistPaise} muted />
      <Row label="Platform (3%)" paise={platformPaise} muted />
    </div>
  );
}

function Row({ label, paise, bold, muted }: { label: string; paise: number; bold?: boolean; muted?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        padding: "4px 0",
        color: muted ? "var(--fg-dim)" : "var(--fg)",
        fontWeight: bold ? 600 : 400,
      }}
    >
      <span>{label}</span>
      <span>
        ₹{(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>
    </div>
  );
}
