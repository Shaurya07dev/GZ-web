"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService, type OeuvreArtwork } from "@/lib/oeuvre-service";

// Oeuvre-side equivalent of .in's /dashboard/coa-nfc page (client ask
// 26 Dec 2026: "COA and Display card missing from oeuvre"). Lists every
// piece the current owner has with its passport (COA), NFC status, and a
// link to view the ceremonial display card. Nothing new per piece — just
// one place to see them all, the way .in's artist dashboard offers them.
export default function OeuvreCoaNfcPage() {
  const { ready } = useRequireAuth();
  const artworksQuery = useQuery({
    queryKey: ["oeuvre-artworks"],
    queryFn: () => oeuvreService.listArtworks(),
    enabled: ready,
  });

  if (!ready) return null;

  const artworks = artworksQuery.data?.artworks ?? [];

  return (
    <>
      <SiteHeader />
      <main className="container-wide">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>
        <div className="page-intro">
          <p className="eyebrow">COA &amp; NFC</p>
          <h1 className="wordmark">Certificates &amp; tags</h1>
          <p className="page-intro-sub">
            Every registered piece gets a Certificate of Authenticity (the
            passport ID below) and an optional NFC/QR tag linked to it.
            Approved pieces show the gold tick; unlinked tags show
            &ldquo;Link NFC&rdquo; so you can pair an NTAG 213 chip.
          </p>
        </div>

        {artworksQuery.isPending ? (
          <div className="card">
            <p className="muted">Loading your pieces…</p>
          </div>
        ) : artworksQuery.isError ? (
          <div className="card">
            <p className="error">
              {artworksQuery.error instanceof Error
                ? artworksQuery.error.message
                : "Couldn't load your collection."}
            </p>
          </div>
        ) : artworks.length === 0 ? (
          <div className="empty">
            <h3 className="wordmark">No pieces yet</h3>
            <p>
              Once you register an artwork, its passport (CoA) and the
              option to link an NFC tag will show up here.
            </p>
            <Link href="/oeuvre/new" className="btn btn-primary">
              Register your first piece
            </Link>
          </div>
        ) : (
          <ul className="transfer-list">
            {artworks.map((a) => (
              <CoaNfcRow key={a.id} artwork={a} />
            ))}
          </ul>
        )}
      </main>
    </>
  );
}

function CoaNfcRow({ artwork }: { artwork: OeuvreArtwork }) {
  const approved = artwork.reviewStatus === "approved";
  const linked = artwork.hasNfc;
  const viewPassportHref = `/verify/oeuvre/${encodeURIComponent(artwork.passportId)}`;
  const linkNfcHref = `/oeuvre/${encodeURIComponent(artwork.id)}/link-nfc`;
  const detailHref = `/oeuvre/${encodeURIComponent(artwork.id)}`;
  return (
    <li className="list-item">
      <div className="list-item-body">
        <p className="list-item-title">
          {artwork.title || "(untitled)"}
          {approved && (
            <>
              {" "}
              <span className="badge badge-success badge-sm">Approved</span>
            </>
          )}
          {linked && (
            <>
              {" "}
              <span className="badge badge-gold badge-sm">NFC linked</span>
            </>
          )}
        </p>
        <p className="list-item-sub">
          Passport{" "}
          <code className="passport-id-inline">{artwork.passportId}</code>
          {artwork.artistName && <> · by {artwork.artistName}</>}
        </p>
      </div>
      <div className="actions-row">
        {approved ? (
          <Link href={viewPassportHref} className="btn btn-sm">
            View display card
          </Link>
        ) : (
          <Link href={detailHref} className="btn btn-sm">
            Finish review
          </Link>
        )}
        {approved && !linked && (
          <Link href={linkNfcHref} className="btn btn-sm btn-primary">
            Link NFC
          </Link>
        )}
      </div>
    </li>
  );
}
