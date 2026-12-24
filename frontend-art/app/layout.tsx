import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Playfair_Display, Inter } from "next/font/google";
import localFont from "next/font/local";
import { Providers } from "./providers";
import "./globals.css";

// Same font trio as galleryzone.in (frontend-web/app/layout.tsx): Playfair
// for display, Inter for body, and the GZ wordmark local font for the
// brand lockup. Variable names are IDENTICAL to .in's so the two sites'
// --font-display / --font-sans / --font-wordmark resolve to the same
// faces — one house, one voice.
const playfair = Playfair_Display({
  variable: "--font-display-raw",
  subsets: ["latin"],
  weight: ["500", "600", "700", "900"],
  style: ["normal", "italic"],
});

// Cinzel with the A's crossbar removed — the brand mark. Byte-identical
// file to frontend-web/app/fonts/GZWordmark-Medium.ttf.
const wordmark = localFont({
  src: "./fonts/GZWordmark-Medium.ttf",
  variable: "--font-wordmark-raw",
  weight: "500",
});

const inter = Inter({
  variable: "--font-body-raw",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.galleryzone.art"),
  title: {
    default: "Oeuvre — your collection, provenance-secured",
    template: "%s · Oeuvre",
  },
  description:
    "The self-custody home for the art you own. Register pieces, link NFC tags, " +
    "and transfer ownership on a chain of provenance you control. From GalleryZone.",
  alternates: { canonical: "./" },
  openGraph: { siteName: "Oeuvre", type: "website", url: "./" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      // Ship SSR with `dark` so the first paint matches defaultTheme="dark"
      // in providers.tsx — otherwise the warm greige light palette flashes
      // for one frame before next-themes swaps the class on the client.
      // suppressHydrationWarning tolerates the one-time server/client class
      // diff when a returning user has `light` stored in localStorage; same
      // pattern .in uses in frontend-web/app/layout.tsx.
      suppressHydrationWarning
      className={`${playfair.variable} ${inter.variable} ${wordmark.variable} dark`}
    >
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
