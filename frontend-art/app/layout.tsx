import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Oeuvre — your collection, provenance-secured",
  description:
    "The self-custody home for the art you own. Register pieces, link NFC tags, " +
    "and transfer ownership on-chain of provenance. From GalleryZone.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
          background: "#0b0908",
          color: "#f5efe6",
          minHeight: "100vh",
        }}
      >
        {children}
      </body>
    </html>
  );
}
