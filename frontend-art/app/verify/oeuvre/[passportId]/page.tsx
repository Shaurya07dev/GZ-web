"use client";

import Image from "next/image";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { DisplayCard } from "@/components/display-card";
import { useAuthState } from "@/lib/use-auth";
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
  const { user } = useAuthState();
  const art = passport.artwork;
  const chainNewestFirst = [...passport.chain].reverse();
  const totalOwners = passport.chain.length;
  const cover = art?.photoPaths[0] ? oeuvrePhotoUrl(art.photoPaths[0]) : null;
  const passportUrl = typeof window !== "undefined" ? window.location.href : "";
  // "Print passport" only for the signed-in current owner (the artist
  // of this piece, since Oeuvre is artist-only per 1 Jan 2027). Other
  // scanners just get a read-only view of the passport. Client 1 Jan
  // 2027: "Print passport option missing (for artist only signed in
  // person not others)".
  const isCurrentOwner =
    user != null && passport.currentOwnerId === user.uid;

  return (
    <article className="passport-page">
      <header className="passport-header">
        <p className="eyebrow">Oeuvre passport</p>
        {/* Use the default h1 face (Playfair Display) — NOT the GZ
            wordmark. The wordmark is a Cinzel-derived brand lockup
            intended for "GalleryZone"/"Oeuvre" lettering; arbitrary
            titles render in small-caps and look awkward (client flag
            26 Dec 2026 on "INDIA"). Playfair matches .in's artwork
            title treatment. */}
        <h1 className="passport-title">{art?.title ?? "(artwork removed)"}</h1>
        {art?.artistName && (
          <p className="passport-byline">
            by <strong>{art.artistName}</strong>
          </p>
        )}
        {/* Price row — sits between artist + the rest. Matches the
            .in passport layout per 1 Jan 2027 directive. */}
        {art && (
          <p className="passport-price accent">
            {art.pricePaise != null && art.pricePaise > 0
              ? `₹${(art.pricePaise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
              : "Price on request"}
          </p>
        )}
        <div className="passport-badges">
          <span className="badge badge-gold">
            Current owner · {passport.currentOwnerDisplayName}
          </span>
          {art?.productCode && (
            <span className="badge">ID {art.productCode}</span>
          )}
          {art?.isCommission && (
            <span className="badge badge-gold">Commissioned work</span>
          )}
        </div>
      </header>

      {/* Display card — the ceremonial snapshot */}
      {art && (
        <section className="passport-section">
          <DisplayCard
            title={art.title}
            artistName={art.artistName}
            artForm={art.artForm}
            medium={art.medium}
            dimensions={art.dimensions}
            yearCreated={art.yearCreated}
            acquiredNote={art.acquiredNote}
            isCommission={art.isCommission}
            pricePaise={art.pricePaise}
            productCode={art.productCode}
            coverImageUrl={cover}
            passportId={passport.passportId}
            passportUrl={passportUrl}
          />
          {isCurrentOwner && (
            <div className="passport-actions no-print">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.print()}
              >
                Print passport
              </button>
              <p className="hint">
                Saves the display card above as a PDF via your
                browser&rsquo;s print dialog. Only visible to you as the
                current owner.
              </p>
            </div>
          )}
        </section>
      )}

      {/* Extra photos */}
      {art && art.photoPaths.length > 1 && (
        <section className="passport-section passport-gallery">
          {art.photoPaths.slice(1).map((p, i) => (
            <div key={p} className="passport-photo">
              <Image
                src={oeuvrePhotoUrl(p)}
                alt={`${art.title} — photo ${i + 2}`}
                fill
                sizes="(max-width: 700px) 90vw, 360px"
                className="photo-tile-img"
                unoptimized
              />
            </div>
          ))}
        </section>
      )}

      <section className="passport-grid">
        <div className="card">
          <p className="eyebrow">Chain of ownership</p>
          <h3 className="card-h2">
            {totalOwners === 1 ? "First and only owner" : `${totalOwners} owners, newest first`}
          </h3>
          <ol className="passport-chain">
            {chainNewestFirst.map((row, i) => (
              <li
                key={`${row.userId}-${row.sinceAt}`}
                className={`passport-chain-row${i === 0 ? " passport-chain-row--current" : ""}`}
              >
                <span className="passport-chain-step">
                  {String(totalOwners - i).padStart(2, "0")}
                </span>
                <div>
                  <div className="passport-chain-name">
                    {row.displayName}
                    {i === 0 && (
                      <>
                        {" "}
                        <span className="badge badge-gold badge-sm">Current</span>
                      </>
                    )}
                  </div>
                  <div className="passport-chain-date">
                    {formatDate(row.sinceAt)}
                    {row.untilAt ? ` → ${formatDate(row.untilAt)}` : " → present"}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="card">
          <p className="eyebrow">Verified by</p>
          <h3 className="card-h2">GalleryZone Oeuvre</h3>
          <p className="payee-hint">
            This passport is tied to an NFC tag on the artwork. Every transfer was
            accepted by the receiving party on this platform. Admins approve every
            piece before it reaches a passport, and the chain of custody can only
            be appended to, not rewritten.
          </p>
          <div className="rule" />
          <p className="eyebrow">Passport ID</p>
          <code className="passport-id-code">{passport.passportId}</code>
        </div>
      </section>

      <GetTheAppCta />

      <footer className="passport-foot">
        Registered on Oeuvre, by{" "}
        <a href="https://galleryzone.in" target="_blank" rel="noreferrer">
          GalleryZone
        </a>
        .
      </footer>
    </article>
  );
}

// Client 31 Dec 2026: NFC scans land on this page, but there was no
// prompt to install the mobile app. Now the passport view ends with a
// "Get the app" block: Play Store for when the Store listing is live,
// and a direct APK link for side-loading until then.
//
// The two URLs are driven by env vars so ops can swap them (moving the
// APK to a new Drive link, switching to Play Store only once the
// listing goes live) without a code change. Missing APK URL hides the
// side-load button entirely — we'd rather show nothing than a broken
// link.
function GetTheAppCta() {
  const playStoreUrl =
    process.env.NEXT_PUBLIC_PLAY_STORE_URL ??
    "https://play.google.com/store/apps/details?id=com.galleryzone.app";
  const apkUrl = process.env.NEXT_PUBLIC_APK_URL ?? "";

  return (
    <section className="get-the-app">
      <div className="card card-highlight">
        <p className="eyebrow">Get the GalleryZone app</p>
        <h3 className="card-h2">Scan, transfer and manage your pieces on your phone</h3>
        <p className="card-highlight-sub">
          The app pairs NFC tags with one tap, keeps the passport chain
          synced offline, and handles secure transfers between owners.
        </p>
        <div className="get-the-app-actions">
          <a
            href={playStoreUrl}
            className="btn btn-primary"
            target="_blank"
            rel="noreferrer"
          >
            Google Play
          </a>
          {apkUrl && (
            <a
              href={apkUrl}
              className="btn btn-ghost"
              // Direct APK download — Android will show "Install from
              // unknown sources" the first time. Expected UX for our
              // beta period, not a bug.
            >
              Download APK
            </a>
          )}
        </div>
      </div>
    </section>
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
