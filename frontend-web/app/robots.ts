import type { MetadataRoute } from "next";
// NEXT_PUBLIC_SITE_URL, else the existing PUBLIC_SITE_URL constant.
import { SITE_URL } from "@/lib/verify-url";

// Public pages are crawlable; signed-in areas, checkout and one-off token
// pages are not. Disallow only keeps polite crawlers out: every private
// route is still protected by sign-in and the API's role guards.
const PRIVATE_PREFIXES = [
  "/admin",
  "/aggregator/", // the portal; /aggregator-terms stays public
  "/dashboard",
  "/account/", // signed-in account area; /account-deletion stays public
  "/checkout",
  "/cart",
  "/wishlist",
  "/transfer/", // per-transfer hand-over links
  "/api/",
  // (auth) route group
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/onboarding",
  "/verify-email",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // "/aggregator/" and "/account/" don't cover the bare paths, so list those too.
      disallow: [...PRIVATE_PREFIXES, "/aggregator$", "/account$"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
