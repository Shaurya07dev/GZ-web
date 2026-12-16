"use client";

import Image from "next/image";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import {
  oeuvrePhotoUrl,
  oeuvreService,
  type OeuvrePassport,
} from "@/lib/oeuvre-service";

// Public page — no auth required. This is what someone sees when they
// scan the NFC tag on a piece of art. Shows the artwork, the CURRENT
// owner's display name, and the chain of past owners.
export default function PublicPassportPage(props: { params: Promise<{ passportId: string }> }) {
  const { passportId } = use(props.params);
  const query = useQuery({
    queryKey: ["oeuvre-passport", passportId],
    queryFn: () => oeuvreService.publicPassport(passportId),
  });

  return (
    <>
      <SiteHeader />
      <main className="container-wide" style={{ paddingTop: 36 }}>
        {query.isPending ? (
          <p className="muted">Loading passport…</p>
        ) : query.isError || !query.data ? (
          <div className="card" style={{ textAlign: "center", padding: 56 }}>
            <h2 style={{ margin: 0 }}>Passport not found</h2>
            <p className="muted" style={{ marginTop: 10 }}>
              This NFC tag doesn&rsquo;t match any registered Oeuvre piece.
              It may have been unlinked by the owner, or the chip was never
              paired.
            </p>
          </div>
        ) : (
          <PassportView passport={query.data} />
        )}
      </main>
    </>
  );
}

function PassportView({ passport }: { passport: OeuvrePassport }) {
  const art = passport.artwork;
  return (
    <div style={{ maxWidth: 900, margin: "0 auto" }}>
      <p
        style={{
          fontSize: 10,
          letterSpacing: "0.3em",
          color: "var(--gold)",
          textTransform: "uppercase",
          marginBottom: 6,
        }}
      >
        Oeuvre passport
      </p>
      <h1 className="oeuvre-wordmark" style={{ margin: "0 0 6px" }}>
        {art?.title ?? "(artwork removed)"}
      </h1>
      <p className="muted" style={{ margin: "0 0 32px" }}>
        Current owner:{" "}
        <strong style={{ color: "var(--fg)" }}>{passport.currentOwnerDisplayName}</strong>
      </p>

      {art && art.photoPaths.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: 12,
            marginBottom: 32,
          }}
        >
          {art.photoPaths.map((p, i) => (
            <div
              key={p}
              style={{
                position: "relative",
                aspectRatio: "4 / 3",
                background: "#1a1613",
                borderRadius: 10,
                overflow: "hidden",
              }}
            >
              <Image
                src={oeuvrePhotoUrl(p)}
                alt={`${art.title} — photo ${i + 1}`}
                fill
                sizes="(max-width: 600px) 90vw, 400px"
                style={{ objectFit: "cover" }}
                unoptimized
              />
            </div>
          ))}
        </div>
      )}

      {art && (
        <section className="card" style={{ marginBottom: 24 }}>
          <h3 style={{ margin: "0 0 10px" }}>Details</h3>
          <dl style={{ margin: 0, display: "grid", gap: 10 }}>
            <Row label="Art form" value={formatArtForm(art.artForm)} />
            {art.medium && <Row label="Medium" value={art.medium} />}
            {art.dimensions && <Row label="Dimensions" value={art.dimensions} />}
          </dl>
        </section>
      )}

      <section className="card">
        <h3 style={{ margin: "0 0 10px" }}>Chain of ownership</h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          Every past owner, newest first.
        </p>
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 12 }}>
          {[...passport.chain].reverse().map((row, i) => (
            <li
              key={`${row.userId}-${row.sinceAt}`}
              style={{
                borderLeft: "2px solid var(--gold)",
                paddingLeft: 14,
              }}
            >
              <p style={{ margin: 0 }}>
                {row.displayName}
                {i === 0 && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 10,
                      letterSpacing: "0.1em",
                      textTransform: "uppercase",
                      color: "var(--gold-bright)",
                    }}
                  >
                    · Current
                  </span>
                )}
              </p>
              <p className="muted" style={{ fontSize: 12, margin: "2px 0 0" }}>
                {formatDate(row.sinceAt)}
                {row.untilAt ? ` → ${formatDate(row.untilAt)}` : " → present"}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <p className="muted" style={{ fontSize: 12, marginTop: 24, textAlign: "center" }}>
        Passport {passport.passportId}
      </p>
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
