import type { MetadataRoute } from "next";
// NEXT_PUBLIC_SITE_URL, else the existing PUBLIC_SITE_URL constant.
import { SITE_URL } from "@/lib/verify-url";
import { PASSPORT_TOPICS } from "@/features/passport/passport-topics";
import { artistService, artworkService, MAX_PAGE_SIZE } from "@/services/artworkService";
import { blogService } from "@/services/blogService";

// Regenerated at most hourly. The static routes are always present; the
// dynamic ones (artworks, artists, blogs) come from the same public list
// endpoints the site already reads. If the API is unreachable (for example
// at build time) each list falls back to nothing, so the sitemap degrades to
// the static routes and never fails the build.
export const revalidate = 3600;

/** Sitemaps cap at 50,000 URLs; we stay far below and bound API calls. */
const MAX_URLS = 5_000;
/** Per-list budget so a hung API can't stall a build or a revalidation. */
const LIST_TIMEOUT_MS = 15_000;

const STATIC_PATHS = [
  "/",
  "/marketplace",
  "/artists",
  "/blogs",
  "/art-supplies",
  "/about",
  "/our-mission",
  "/faq",
  "/contact",
  "/terms",
  "/privacy",
  "/cookies",
  "/artist-terms",
  "/aggregator-terms",
  "/account-deletion",
  ...PASSPORT_TOPICS.map((t) => `/passport/${t.slug}`),
];

const url = (path: string) => `${SITE_URL}${path === "/" ? "" : path}`;

async function withTimeout<T>(label: string, work: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[sitemap] ${label}: timed out after ${LIST_TIMEOUT_MS}ms, skipping`);
      resolve(fallback);
    }, LIST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      work.catch((error: unknown) => {
        console.warn(`[sitemap] ${label}: ${error instanceof Error ? error.message : String(error)}, skipping`);
        return fallback;
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function artworkIds(limit: number): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ids.length < limit; page++) {
    const result = await artworkService.list({ page }, MAX_PAGE_SIZE);
    ids.push(...result.artworks.map((a) => a.id));
    if (result.artworks.length === 0 || page * result.pageSize >= result.total) break;
  }
  return ids.slice(0, limit);
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [artworks, artists, blogs] = await Promise.all([
    withTimeout("artworks", artworkIds(MAX_URLS), [] as string[]),
    withTimeout("artists", artistService.list(), []),
    withTimeout("blogs", blogService.listPublished(), []),
  ]);

  const entries: MetadataRoute.Sitemap = [
    ...STATIC_PATHS.map((path) => ({ url: url(path) })),
    ...artworks.map((id) => ({ url: url(`/marketplace/${encodeURIComponent(id)}`) })),
    ...artists.map((a) => ({ url: url(`/artists/${encodeURIComponent(a.id)}`) })),
    ...blogs.map((b) => ({
      url: url(`/blogs/${encodeURIComponent(b.slug)}`),
      ...(b.publishedAt ? { lastModified: b.publishedAt } : {}),
    })),
  ];
  return entries.slice(0, MAX_URLS);
}
