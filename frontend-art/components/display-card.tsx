"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

// A "display card" for an Oeuvre piece — a printable snapshot with
// the artwork image on the left and a QR to the public passport on the
// right. Ceremonial look (gold borders, serif type) matching .in's
// certificate style so the two products visibly share a house.
// Container-query units (cqw) keep it crisp at any size; the owner can
// print it 148mm wide and it stays sharp.

export interface DisplayCardProps {
  title: string;
  artistName: string;
  artForm: string;
  medium: string;
  dimensions: string;
  yearCreated: number | null;
  acquiredNote: string | null;
  isCommission: boolean;
  /** Paise. Null = "price on request". Rendered under the title on
   *  the passport per 1 Jan 2027 owner directive. */
  pricePaise: number | null;
  /** Short human-readable ID — "GZO000123". Client flag 1 Jan 2027:
   *  "No art work id in oeuvre". */
  productCode: string | null;
  coverImageUrl: string | null;
  passportId: string;
  passportUrl: string;
}

const GOLD = "#c9a46b";
const GOLD_BRIGHT = "#e8c389";

export function DisplayCard(props: DisplayCardProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Lazy QR generation — only the client needs it, so we fetch the
  // qrcode module on demand. No server-side rendering cost.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const QRCode = (await import("qrcode")).default;
        const url = await QRCode.toDataURL(props.passportUrl, {
          errorCorrectionLevel: "M",
          margin: 1,
          scale: 10,
          color: { dark: "#1a1309", light: "#f5efe6" },
        });
        if (!cancelled) setQrDataUrl(url);
      } catch (err) {
        console.warn("qr generation failed", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.passportUrl]);

  return (
    <div
      style={{
        containerType: "inline-size",
        background: "linear-gradient(145deg, #15110f, #0b0908)",
        border: `2px solid ${GOLD}`,
        borderRadius: 14,
        padding: 0,
        aspectRatio: "16 / 10", // 148×92 printable
        position: "relative",
        overflow: "hidden",
        boxShadow: "0 0 60px -15px rgba(201,164,107,0.35)",
      }}
    >
      {/* Decorative inner border */}
      <div
        style={{
          position: "absolute",
          inset: "3.2cqw",
          border: `1px solid rgba(201,164,107,0.35)`,
          borderRadius: 10,
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          position: "absolute",
          inset: "4.8cqw",
          display: "grid",
          gridTemplateColumns: "1.3fr 1fr",
          gap: "4.5cqw",
        }}
      >
        {/* LEFT: artwork image + title */}
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div
            style={{
              position: "relative",
              flex: 1,
              borderRadius: 6,
              overflow: "hidden",
              background: "#1d1814",
              border: "1px solid rgba(201,164,107,0.25)",
            }}
          >
            {props.coverImageUrl ? (
              <Image
                src={props.coverImageUrl}
                alt={props.title}
                fill
                sizes="400px"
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
                  color: "rgba(145,133,119,0.6)",
                  fontSize: "2.2cqw",
                }}
              >
                No image
              </div>
            )}
          </div>
          <div style={{ marginTop: "2cqw" }}>
            <p
              style={{
                margin: 0,
                fontSize: "3.2cqw",
                fontFamily: "ui-serif, Georgia, 'Times New Roman', serif",
                fontWeight: 400,
                color: "#f5efe6",
                lineHeight: 1.1,
                letterSpacing: "-0.015em",
              }}
            >
              {props.title}
            </p>
            {props.artistName && (
              <p
                style={{
                  margin: "0.6cqw 0 0",
                  fontSize: "1.9cqw",
                  color: "rgba(201,164,107,0.9)",
                  letterSpacing: "0.04em",
                }}
              >
                by {props.artistName}
              </p>
            )}
            {/* Price row — sits under the title + artist name, per
                1 Jan 2027 owner directive ("add a section for price
                here, below the artwork title"). Null = "Price on
                request"; a value renders in ₹. Not meant to act as a
                marketplace CTA — passport is a provenance document;
                buyers negotiate offline. */}
            <p
              style={{
                margin: "1cqw 0 0",
                fontSize: "2.2cqw",
                fontFamily: "ui-serif, Georgia, 'Times New Roman', serif",
                fontWeight: 500,
                color: GOLD_BRIGHT,
                letterSpacing: "0.01em",
              }}
            >
              {formatPrice(props.pricePaise)}
            </p>
          </div>
        </div>

        {/* RIGHT: details + QR */}
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", minWidth: 0 }}>
          <div>
            {/* Brand lockup — logo mark + wordmark. Client 1 Jan 2027:
                "logo is missing in the passport". Revised 2 Jan 2027
                ("Logo color wrong white G in black BG"): the brand
                mark is a BLACK G with an India map carving + gold Z.
                On the dark card, we surround it with a cream pill so
                the black-G version renders with its intended colours
                instead of disappearing into the background. */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "1cqw",
                marginBottom: "1.2cqw",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "4cqw",
                  height: "4cqw",
                  borderRadius: "50%",
                  background: "#f5efe6",
                  border: `1px solid ${GOLD}`,
                  padding: "0.4cqw",
                }}
              >
                <Image
                  src="/brand/gz-logo-mark.png"
                  alt="GalleryZone"
                  width={44}
                  height={44}
                  style={{
                    width: "3cqw",
                    height: "3cqw",
                    objectFit: "contain",
                  }}
                />
              </span>
              <p
                style={{
                  margin: 0,
                  fontSize: "1.5cqw",
                  letterSpacing: "0.22em",
                  textTransform: "uppercase",
                  color: GOLD,
                }}
              >
                GalleryZone · Oeuvre
              </p>
            </div>
            <h3
              style={{
                margin: "0 0 2cqw",
                fontSize: "2cqw",
                fontFamily: "ui-serif, Georgia, 'Times New Roman', serif",
                fontWeight: 400,
                color: "#f5efe6",
              }}
            >
              Digital passport
            </h3>
            <DetailRow label="Art form" value={formatArtForm(props.artForm)} />
            {props.medium && <DetailRow label="Medium" value={props.medium} />}
            {props.dimensions && <DetailRow label="Dimensions" value={props.dimensions} />}
            {props.yearCreated !== null && <DetailRow label="Year" value={String(props.yearCreated)} />}
            {props.acquiredNote && <DetailRow label="Acquired" value={props.acquiredNote} />}
            {props.productCode && (
              <DetailRow label="Artwork ID" value={props.productCode} />
            )}
            {props.isCommission && (
              <p
                style={{
                  margin: "1.2cqw 0 0",
                  fontSize: "1.3cqw",
                  color: GOLD_BRIGHT,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  fontWeight: 500,
                }}
              >
                ✦ Commissioned work
              </p>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "flex-end", gap: "2.4cqw" }}>
            <div
              style={{
                width: "14cqw",
                height: "14cqw",
                background: "#f5efe6",
                padding: "0.7cqw",
                borderRadius: 4,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {qrDataUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={qrDataUrl} alt="Scan for passport" style={{ width: "100%", height: "100%" }} />
              )}
            </div>
            <div style={{ fontSize: "1.3cqw", color: "rgba(201,164,107,0.75)", lineHeight: 1.4 }}>
              <p style={{ margin: 0, textTransform: "uppercase", letterSpacing: "0.15em" }}>Scan to verify</p>
              <p style={{ margin: "0.5cqw 0 0", fontFamily: "ui-monospace, monospace", color: "rgba(245,239,230,0.6)", fontSize: "1.2cqw" }}>
                {props.passportId.slice(0, 10)}…
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", gap: "1.5cqw", padding: "0.5cqw 0", borderBottom: "1px dotted rgba(201,164,107,0.18)" }}>
      <span style={{ fontSize: "1.3cqw", color: "rgba(145,133,119,0.9)", letterSpacing: "0.08em", textTransform: "uppercase", minWidth: "7cqw" }}>
        {label}
      </span>
      <span style={{ fontSize: "1.6cqw", color: "#f5efe6", flex: 1 }}>{value}</span>
    </div>
  );
}

function formatArtForm(a: string): string {
  const words = a.replace(/_/g, " ").split(" ");
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

function formatPrice(paise: number | null): string {
  if (paise == null || paise <= 0) return "Price on request";
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}
