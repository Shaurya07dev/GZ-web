import Link from "next/link";
import { SiteHeader } from "./site-header";

// Marketing one-pager. Intentionally sparse — Oeuvre is a utility
// product, not a destination. Phase 3 scope.
export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <section
          style={{
            minHeight: "calc(100vh - 56px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "48px 24px",
          }}
        >
          <div style={{ maxWidth: 680, textAlign: "center" }}>
            <p
              style={{
                fontSize: 11,
                letterSpacing: "0.3em",
                color: "var(--gold)",
                textTransform: "uppercase",
                margin: 0,
              }}
            >
              GalleryZone presents
            </p>
            <h1
              className="oeuvre-wordmark"
              style={{ fontSize: 72, lineHeight: 1, margin: "20px 0 28px" }}
            >
              Oeuvre
            </h1>
            <p
              style={{
                fontSize: 19,
                lineHeight: 1.55,
                color: "var(--muted)",
                margin: "0 0 36px",
                maxWidth: 560,
                marginLeft: "auto",
                marginRight: "auto",
              }}
            >
              The self-custody home for the art you own. Register your pieces,
              link an NFC tag, and transfer ownership on a chain of provenance
              you control.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
              <Link href="/sign-up" className="btn btn-primary">
                Register your first piece
              </Link>
              <Link href="/sign-in" className="btn">
                Sign in
              </Link>
            </div>
          </div>
        </section>

        <section
          style={{
            borderTop: "1px solid var(--border)",
            padding: "72px 24px",
          }}
        >
          <div
            className="container-wide"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 24,
            }}
          >
            <Feature
              step="01"
              title="Register"
              body="Add each piece in your collection with photos, medium and dimensions. One minute per artwork."
            />
            <Feature
              step="02"
              title="Link an NFC tag"
              body="Tap an NTAG 215 chip to pair it to this specific piece. The tag physically travels with the artwork from here on."
            />
            <Feature
              step="03"
              title="Transfer"
              body="When you sell, lend or gift the piece, initiate a transfer. The new owner accepts in their own Oeuvre account; the chain of custody updates on the public passport."
            />
          </div>
        </section>

        <footer
          style={{
            borderTop: "1px solid var(--border)",
            padding: "28px 24px",
            textAlign: "center",
            color: "var(--muted)",
            fontSize: 13,
          }}
        >
          Part of{" "}
          <a href="https://galleryzone.in" style={{ color: "var(--gold-bright)" }}>
            galleryzone.in
          </a>{" "}
          · Built for collectors.
        </footer>
      </main>
    </>
  );
}

function Feature({ step, title, body }: { step: string; title: string; body: string }) {
  return (
    <div className="card">
      <p
        style={{
          fontSize: 11,
          letterSpacing: "0.2em",
          color: "var(--gold)",
          textTransform: "uppercase",
          margin: 0,
        }}
      >
        {step}
      </p>
      <h3 style={{ margin: "8px 0 6px" }}>{title}</h3>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>
        {body}
      </p>
    </div>
  );
}
