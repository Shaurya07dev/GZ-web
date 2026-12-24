import type { Metadata } from "next";
import { Playfair_Display, Inter } from "next/font/google";
import localFont from "next/font/local";
import { ThemeProvider } from "@/components/theme-provider";
import { QueryProvider } from "@/components/providers/query-provider";
import { Toaster } from "@/components/ui/sonner";
import { CookieConsentBanner } from "@/components/cookie-consent-banner";
import { MobileBottomNav } from "@/components/shared/mobile-bottom-nav";
import { AssistantWidget } from "@/features/assistant/assistant-widget";
import { SITE_URL } from "@/lib/verify-url";
import "./globals.css";

const playfair = Playfair_Display({
  variable: "--font-display-raw",
  subsets: ["latin"],
  weight: ["500", "600", "700", "900"],
  style: ["normal", "italic"],
});

// The GalleryZone wordmark: Cinzel (OFL) with the A's crossbar taken off, like
// the brand banner (client, 11 Dec 2026). Built by
// mobile/assets/fonts/make_wordmark_font.py. Write it "GalleryZone": its
// lowercase are small capitals.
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
  metadataBase: new URL(SITE_URL),
  title: "GalleryZone | Your Art Deserves an Identity",
  description:
    "Buy original artwork from verified Indian artists. Every piece on GalleryZone carries a digital passport and a certificate of authenticity.",
  // "./" resolves to each page's own path, without query strings.
  alternates: { canonical: "./" },
  openGraph: { siteName: "GalleryZone", type: "website", locale: "en_IN", url: "./" },
  twitter: { card: "summary_large_image" },
  // Google Search Console site verification — required for Play Console's
  // "verify organization's website" step so Android apps can publish under
  // the Galleryzone Private Limited organisation. Next.js renders this as
  // <meta name="google-site-verification" content="..."> in <head>. Leave
  // in place indefinitely; removing it reverts the site to unverified.
  verification: {
    google: "DVlXQRsXlVbnxCkfVAPHl6LIwJmLvNrhW4rQHdBxogA",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      // Ships SSR output with `dark` already applied so first paint on a
      // dark-default theme never flashes the light-theme logo (black mark)
      // on a dark background. next-themes still swaps it to `light` on the
      // client if the user has that stored in their preference; its inline
      // script runs before React hydrates, and suppressHydrationWarning
      // tolerates that one-time server/client class mismatch.
      className={`${playfair.variable} ${inter.variable} ${wordmark.variable} dark h-full antialiased`}
    >
      <body
        className="min-h-full flex flex-col bg-background text-foreground pb-16 lg:pb-0"
        suppressHydrationWarning
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem={false}
          disableTransitionOnChange
        >
          <QueryProvider>
            {children}
            <MobileBottomNav />
            <AssistantWidget />
          </QueryProvider>
          <Toaster />
          <CookieConsentBanner />
        </ThemeProvider>
      </body>
    </html>
  );
}
