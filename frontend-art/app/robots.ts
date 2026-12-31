import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.galleryzone.art";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/oeuvre", "/profile"] },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
