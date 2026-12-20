"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

export default function InitiateTransferPage(props: { params: Promise<{ artworkId: string }> }) {
  const { artworkId } = use(props.params);
  const { ready } = useRequireAuth();
  const router = useRouter();
  const qc = useQueryClient();

  const [channel, setChannel] = useState<"email" | "phone">("email");
  const [value, setValue] = useState("");
  const [priceRupees, setPriceRupees] = useState("");
  const [error, setError] = useState<string | null>(null);

  const artwork = useQuery({
    queryKey: ["oeuvre-artwork", artworkId],
    queryFn: () => oeuvreService.getArtwork(artworkId),
    enabled: ready,
  });

  // Sender-declared price in rupees → paise. Blank / NaN → 0 so the
  // preview reads "₹0 fee" rather than NaN; the server enforces min 1.
  const priceRupeesNum = Number.parseFloat(priceRupees.replace(/,/g, "").trim());
  const givingPricePaise = Number.isFinite(priceRupeesNum) && priceRupeesNum > 0
    ? Math.round(priceRupeesNum * 100)
    : 0;
  const feePaise = Math.round(givingPricePaise * 0.05);
  const artistPaise = Math.round(givingPricePaise * 0.02);
  const platformPaise = feePaise - artistPaise;

  const mutation = useMutation({
    mutationFn: () =>
      oeuvreService.initiateTransfer({
        artworkId,
        toEmail: channel === "email" ? value.trim() : null,
        toPhone: channel === "phone" ? value.trim() : null,
        givingPricePaise,
      }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      // Send the sender straight to pay the 5% fee — the recipient can't
      // accept until it's captured, so landing them anywhere else would
      // just mean one more step to find this screen.
      router.push(`/oeuvre/transfers/${encodeURIComponent(result.transferId)}/pay-fee`);
    },
    onError: (err: Error) => setError(err.message),
  });

  if (!ready) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (channel === "phone" && !/^\+?[0-9]{10,15}$/.test(value.trim())) {
      setError("Enter a valid phone number — digits only, optional + prefix.");
      return;
    }
    if (givingPricePaise < 1) {
      setError("Enter the price this piece is changing hands at.");
      return;
    }
    mutation.mutate();
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href={`/oeuvre/${encodeURIComponent(artworkId)}`} className="back-link">
          ← Back to piece
        </Link>
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Transfer ownership</p>
          <h1 className="wordmark">Pass it on</h1>
          {artwork.data && (
            <p className="muted" style={{ marginTop: 6 }}>
              Transferring <strong style={{ color: "var(--fg)" }}>{artwork.data.title}</strong>
            </p>
          )}
        </div>

        <div className="card">
          <p className="muted" style={{ marginTop: 0, fontSize: "0.92rem" }}>
            The recipient gets an email or SMS with a link to accept. If they
            don&rsquo;t have an Oeuvre account yet, they&rsquo;re invited to
            create one — the transfer waits up to 30 days.
          </p>

          <form onSubmit={submit} style={{ marginTop: "var(--sp-5)" }}>
            <div
              role="tablist"
              style={{
                display: "flex",
                gap: 4,
                background: "var(--bg-elev-2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-md)",
                padding: 4,
                marginBottom: "var(--sp-4)",
              }}
            >
              <ChannelOption
                active={channel === "email"}
                onClick={() => setChannel("email")}
                label="Email"
              />
              <ChannelOption
                active={channel === "phone"}
                onClick={() => setChannel("phone")}
                label="Phone"
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="recipient">
                {channel === "email" ? "Recipient email" : "Recipient phone"}
              </label>
              <input
                id="recipient"
                type={channel === "email" ? "email" : "tel"}
                required
                className="input"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                disabled={mutation.isPending}
                placeholder={channel === "email" ? "collector@example.com" : "+919876543210"}
              />
              {channel === "phone" && (
                <p className="hint">Include the country code, e.g. +91 for India.</p>
              )}
            </div>

            <div className="field">
              <label className="label" htmlFor="price">
                Transfer price (₹)
              </label>
              <input
                id="price"
                type="number"
                min="1"
                step="1"
                required
                className="input"
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                disabled={mutation.isPending}
                placeholder="e.g. 25000"
              />
              <p className="hint">
                The price the piece is changing hands at. GalleryZone collects a 5% transfer fee
                on this — 2% goes back to you as the registered artist, 3% to the platform. You
                pay this fee before the recipient can accept.
              </p>
            </div>

            {givingPricePaise > 0 && (
              <div
                style={{
                  background: "var(--bg-elev-2)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-md)",
                  padding: "var(--sp-3)",
                  marginBottom: "var(--sp-4)",
                  fontSize: "0.9rem",
                }}
              >
                <FeeRow label="You pay (5% fee)" paise={feePaise} bold />
                <FeeRow label="of which artist royalty (2%)" paise={artistPaise} muted />
                <FeeRow label="of which platform (3%)" paise={platformPaise} muted />
              </div>
            )}

            {error && <p className="error">{error}</p>}

            <button
              type="submit"
              className="btn btn-primary btn-block btn-lg"
              disabled={mutation.isPending}
              style={{ marginTop: "var(--sp-4)" }}
            >
              {mutation.isPending ? "Sending…" : "Continue to fee payment"}
            </button>
          </form>
        </div>
      </main>
    </>
  );
}

function FeeRow({ label, paise, bold, muted }: { label: string; paise: number; bold?: boolean; muted?: boolean }) {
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
      <span>₹{(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
    </div>
  );
}

function ChannelOption({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      style={{
        flex: 1,
        background: active ? "var(--gold)" : "transparent",
        color: active ? "#1a1309" : "var(--fg-dim)",
        border: "none",
        padding: "8px 12px",
        borderRadius: "var(--radius-sm)",
        fontSize: "0.88rem",
        fontWeight: 500,
        transition: "all 160ms var(--easing)",
      }}
    >
      {label}
    </button>
  );
}
