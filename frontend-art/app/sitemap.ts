import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.galleryzone.art";

// Public marketing and account-entry pages. Passports are reached by NFC tag.
export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/sign-in", "/sign-up"].map((path) => ({ url: `${SITE}${path}` }));
}
