// Minimal landing page — placeholder until Phase 3 ships the real pages.
// The scaffolding here exists so Vercel has something to detect + build
// from frontend-art/ as the Root Directory. Real marketing + auth +
// dashboard arrives in the Phase 3 PR.

export default function LandingPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "48px 24px",
      }}
    >
      <div style={{ maxWidth: 560, textAlign: "center" }}>
        <p
          style={{
            fontSize: 11,
            letterSpacing: "0.3em",
            color: "#C9A46B",
            textTransform: "uppercase",
            margin: 0,
          }}
        >
          GalleryZone presents
        </p>
        <h1
          style={{
            fontSize: 56,
            fontWeight: 300,
            lineHeight: 1.05,
            margin: "16px 0 24px",
            letterSpacing: "-0.02em",
          }}
        >
          Oeuvre
        </h1>
        <p style={{ fontSize: 17, lineHeight: 1.6, color: "#b8ad9a", margin: 0 }}>
          The self-custody home for the art you own. Register your pieces,
          link an NFC tag, and transfer ownership on a chain of provenance
          you control.
        </p>
        <p
          style={{
            marginTop: 32,
            fontSize: 13,
            color: "#8a8275",
            fontStyle: "italic",
          }}
        >
          Opening soon. Follow us on galleryzone.in for updates.
        </p>
      </div>
    </main>
  );
}
