"use client";

import Link from "next/link";
import { SiteHeader } from "./site-header";
import { useAuthState } from "@/lib/use-auth";

// Marketing one-pager. CTAs are auth-aware — signed-in users see an
// invitation back to their collection instead of a confusing
// "Register your first piece" / "Sign in" pair that doesn't apply to
// their state.
export default function LandingPage() {
  const { user, loading } = useAuthState();

  return (
    <>
      <SiteHeader />
      <main>
        <section className="hero">
          <p className="eyebrow hero-eyebrow">GalleryZone presents</p>
          <h1 className="wordmark">Oeuvre</h1>
          <p className="hero-lead">
            The self-custody home for the art you own. Register your pieces,
            link an NFC tag, and transfer ownership on a chain of provenance
            you control.
          </p>

          <div className="hero-ctas">
            {loading ? null : user ? (
              <>
                <Link href="/oeuvre" className="btn btn-primary btn-lg">
                  Open your collection
                </Link>
                <Link href="/oeuvre/new" className="btn btn-lg">
                  Add a piece
                </Link>
              </>
            ) : (
              <>
                <Link href="/sign-up" className="btn btn-primary btn-lg">
                  Create your archive
                </Link>
                <a href="#how" className="btn btn-lg">
                  How it works
                </a>
              </>
            )}
          </div>
        </section>

        <section id="how" className="band">
          <div className="container-wide">
            <div className="band-title">
              <p className="eyebrow">How it works</p>
              <h2 className="wordmark">Three steps, one minute each</h2>
            </div>

            <div className="grid-features">
              <Feature
                step="01"
                title="Register the piece"
                body="Title, medium, dimensions, a few photos. The passport is stamped the moment you save."
              />
              <Feature
                step="02"
                title="Link an NFC tag"
                body="Tap an NTAG 213 chip against your phone. The tag physically travels with the artwork from here on."
              />
              <Feature
                step="03"
                title="Transfer ownership"
                body="Sell, lend, or gift the piece. The new owner accepts in their own Oeuvre account; the chain updates on the public passport."
              />
            </div>
          </div>
        </section>

        <section className="band">
          <div className="container-wide" style={{ maxWidth: 780, textAlign: "center" }}>
            <p className="eyebrow">What a scan reveals</p>
            <h2 className="wordmark" style={{ marginTop: 16 }}>
              A permanent, verifiable story
            </h2>
            <p className="dim" style={{ fontSize: "1rem", marginTop: 16 }}>
              Every piece you register gets a public passport. A buyer, a
              gallery, or the next generation can scan the NFC tag and see
              every hand it&rsquo;s passed through — nothing more, nothing
              less. No marketplace, no clutter, no personal data except the
              owner&rsquo;s display name.
            </p>
            <div style={{ marginTop: 32 }}>
              {!user && !loading && (
                <Link href="/sign-up" className="btn btn-primary btn-lg">
                  Start your archive
                </Link>
              )}
              {user && (
                <Link href="/oeuvre/new" className="btn btn-primary btn-lg">
                  Add your next piece
                </Link>
              )}
            </div>
          </div>
        </section>

        <footer className="footer">
          Part of{" "}
          <a href="https://galleryzone.in" target="_blank" rel="noreferrer">
            galleryzone.in
          </a>{" "}
          — built for collectors.
        </footer>
      </main>
    </>
  );
}

function Feature({ step, title, body }: { step: string; title: string; body: string }) {
  return (
    <div className="feature">
      <span className="feature-step">{step}</span>
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}
