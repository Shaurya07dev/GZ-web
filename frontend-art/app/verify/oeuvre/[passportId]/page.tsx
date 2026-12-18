"use client";

import Image from "next/image";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { DisplayCard } from "@/components/display-card";
import {
  oeuvrePhotoUrl,
  oeuvreService,
  type OeuvrePassport,
} from "@/lib/oeuvre-service";

// Public page — no auth required. Scanning an NFC tag or opening a
// shared passport link lands here. Three sections top → bottom:
//   1. Display card — the certificate-styled snapshot anyone can
//      recognise as official provenance (artwork image + QR back to
//      this page + GalleryZone branding).
//   2. Chain of ownership — timeline of past owners with the current
//      owner highlighted in gold.
//   3. Verified-by block — passport id + GalleryZone footer so the
//      scanner knows who's behind the chain.
export default function PublicPassportPage(props: { params: Promise<{ passportId: string }> }) {
  const { passportId } = use(props.params);
  const query = useQuery({
    queryKey: ["oeuvre-passport", passportId],
    queryFn: () => oeuvreService.publicPassport(passportId),
  });

  return (
    <>
      <SiteHeader />
      <main className="container-wide">
        {query.isPending ? (
          <p className="muted">Loading passport…</p>
        ) : query.isError || !query.data ? (
          <div className="empty">
            <h3 className="wordmark">Passport not found</h3>
            <p>
              This NFC tag doesn&rsquo;t resolve to a registered Oeuvre piece.
              It may have been unlinked by the owner, or the chip was never
              paired with an artwork.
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
  const chainNewestFirst = [...passport.chain].reverse();
  const totalOwners = passport.chain.length;
  const cover = art?.photoPaths[0] ? oeuvrePhotoUrl(art.photoPaths[0]) : null;
  const passportUrl = typeof window !== "undefined" ? window.location.href : "";

  return (
    <article style={{ maxWidth: 920, margin: "0 auto" }}>
      <header style={{ textAlign: "center", marginBottom: "var(--sp-8)" }}>
        <p className="eyebrow">Oeuvre passport</p>
        <h1 className="wordmark" style={{ marginTop: 12, marginBottom: 8 }}>
          {art?.title ?? "(artwork removed)"}
        </h1>
        {art?.artistName && (
          <p className="dim" style={{ fontSize: "1.05rem", margin: "0 0 6px" }}>
            by <strong style={{ color: "var(--fg)" }}>{art.artistName}</strong>
          </p>
        )}
        <span className="badge badge-gold" style={{ marginTop: 10 }}>
          Current owner · {passport.currentOwnerDisplayName}
        </span>
        {art?.isCommission && (
          <>
            {" "}
            <span className="badge badge-gold" style={{ marginTop: 10 }}>
              Commissioned work
            </span>
          </>
        )}
      </header>

      {/* Display card — the ceremonial snapshot */}
      {art && (
        <section style={{ marginBottom: "var(--sp-10)" }}>
          <DisplayCard
            title={art.title}
            artistName={art.artistName}
            artForm={art.artForm}
            medium={art.medium}
            dimensions={art.dimensions}
            yearCreated={art.yearCreated}
            acquiredNote={art.acquiredNote}
            isCommission={art.isCommission}
            coverImageUrl={cover}
            passportId={passport.passportId}
            passportUrl={passportUrl}
          />
        </section>
      )}

      {/* Extra photos */}
      {art && art.photoPaths.length > 1 && (
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: "var(--sp-3)",
            marginBottom: "var(--sp-10)",
          }}
        >
          {art.photoPaths.slice(1).map((p, i) => (
            <div
              key={p}
              style={{
                position: "relative",
                aspectRatio: "4 / 3",
                background: "var(--bg-elev-2)",
                borderRadius: "var(--radius-lg)",
                overflow: "hidden",
                border: "1px solid var(--border)",
              }}
            >
              <Image
                src={oeuvrePhotoUrl(p)}
                alt={`${art.title} — photo ${i + 2}`}
                fill
                sizes="(max-width: 700px) 90vw, 360px"
                style={{ objectFit: "cover" }}
                unoptimized
              />
            </div>
          ))}
        </section>
      )}

      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: "var(--sp-5)",
        }}
      >
        <div className="card">
          <p className="eyebrow">Chain of ownership</p>
          <h3 className="wordmark" style={{ margin: "6px 0 var(--sp-4)" }}>
            {totalOwners === 1 ? "First and only owner" : `${totalOwners} owners, newest first`}
          </h3>
          <ol
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "flex",
              flexDirection: "column",
              gap: "var(--sp-4)",
            }}
          >
            {chainNewestFirst.map((row, i) => (
              <li
                key={`${row.userId}-${row.sinceAt}`}
                style={{
                  position: "relative",
                  paddingLeft: "var(--sp-5)",
                  borderLeft: `2px solid ${i === 0 ? "var(--gold)" : "var(--border-strong)"}`,
                }}
              >
                <p style={{ margin: 0, fontWeight: 500 }}>
                  {row.displayName}
                  {i === 0 && (
                    <span style={{ marginLeft: 8 }}>
                      <span className="badge badge-gold" style={{ fontSize: "0.65rem" }}>Current</span>
                    </span>
                  )}
                </p>
                <p className="muted" style={{ fontSize: "0.82rem", marginTop: 4 }}>
                  {formatDate(row.sinceAt)}
                  {row.untilAt ? ` → ${formatDate(row.untilAt)}` : " → present"}
                </p>
              </li>
            ))}
          </ol>
        </div>

        <div className="card">
          <p className="eyebrow">Verified by</p>
          <h3 className="wordmark" style={{ margin: "6px 0 var(--sp-3)" }}>
            GalleryZone Oeuvre
          </h3>
          <p className="muted" style={{ fontSize: "0.9rem", margin: 0 }}>
            This passport is tied to an NFC tag on the artwork. Every
            transfer was accepted by the receiving party on this
            platform. Admins approve every piece before it reaches a
            passport, and the chain of custody can only be appended to,
            not rewritten.
          </p>
          <div className="rule" />
          <p className="eyebrow" style={{ marginBottom: 6 }}>Passport ID</p>
          <code
            style={{
              display: "block",
              padding: "8px 12px",
              background: "var(--bg-elev-2)",
              borderRadius: "var(--radius-sm)",
              fontSize: "0.82rem",
              color: "var(--fg-dim)",
              wordBreak: "break-all",
            }}
          >
            {passport.passportId}
          </code>
        </div>
      </section>

      <footer
        style={{
          textAlign: "center",
          color: "var(--muted)",
          fontSize: "0.85rem",
          margin: "var(--sp-12) 0 var(--sp-6)",
        }}
      >
        Registered on Oeuvre, by{" "}
        <a href="https://galleryzone.in" target="_blank" rel="noreferrer">
          GalleryZone
        </a>
        .
      </footer>
    </article>
  );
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
