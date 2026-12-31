import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { HeroSection } from "@/features/landing/hero-section";
import { IdentitySection } from "@/features/landing/identity-section";
import { PromoBanner } from "@/features/landing/promo-banner";
import { EcosystemSection } from "@/features/landing/ecosystem-section";
import { JourneySection } from "@/features/landing/journey-section";
import { EarlyProgramSection } from "@/features/landing/early-program-section";
import { ClosingCtaSection } from "@/features/landing/closing-cta-section";
import { FaqSection } from "@/features/landing/faq-section";
import { JsonLd } from "@/components/shared/json-ld";
import { SITE_URL } from "@/lib/verify-url";

const ORGANIZATION = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "GalleryZone",
      url: SITE_URL,
      logo: `${SITE_URL}/brand/gz-logo.png`,
      sameAs: [
        "https://www.instagram.com/galleryzone.in",
        "https://www.linkedin.com/company/galleryzone/",
      ],
    },
    {
      "@type": "WebSite",
      name: "GalleryZone",
      url: SITE_URL,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
};

export default function Home() {
  return (
    <>
      <JsonLd data={ORGANIZATION} />
      <SiteHeader />
      <main className="flex flex-1 flex-col">
        <HeroSection />
        <PromoBanner />
        <IdentitySection />
        <EcosystemSection />
        <JourneySection />
        <FaqSection />
        <EarlyProgramSection />
        <ClosingCtaSection />
      </main>
      <SiteFooter />
    </>
  );
}
