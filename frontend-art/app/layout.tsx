import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://galleryzone.art"),
  title: {
    default: "Oeuvre — your collection, provenance-secured",
    template: "%s · Oeuvre",
  },
  description:
    "The self-custody home for the art you own. Register pieces, link NFC tags, " +
    "and transfer ownership on a chain of provenance you control. From GalleryZone.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
