// A stand-in for the public read routes of the GalleryZone API, so smoke tests
// need no backend and no secrets. A real server, not page.route(): the artwork
// and artist pages and the sitemap fetch on the Next server, which the browser
// cannot intercept. Started by playwright.config.ts.
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_API_PORT || 4010);

const artwork = (id, title, category, medium) => ({
  id, productCode: `GZ-${id}`, artistId: 'smoke-artist', artistName: 'Asha Smoke', title,
  description: `${title}, a fixture piece.`, category, medium, dimensions: '30 x 40 cm', yearCreated: 2025,
  images: [], displayPricePaise: 2_500_000, status: 'marketplace', listingType: 'marketplace_only',
  rarityType: null, createdAt: '2026-01-01T00:00:00.000Z', artistLocation: 'Pune', sizeBand: 'medium',
});
const ARTWORKS = [
  artwork('smoke-painting', 'Monsoon Fixture', 'painting', 'Oil'),
  artwork('smoke-sculpture', 'Bronze Fixture', 'sculpture', 'Bronze'),
];
// Reached by id only (not in the listing), for tests that need a real photo to zoom.
const WITH_PHOTO = {
  ...artwork('fixture-with-photo', 'Photo Fixture', 'painting', 'Oil'),
  images: [{ url: '/brand/gz-app-icon.png', thumbnailUrl: null, altText: 'Photo Fixture', sortOrder: 0 }],
};
const ARTIST = {
  id: 'smoke-artist', name: 'Asha Smoke', headline: 'Painter', bio: 'Fixture biography.', location: 'Pune',
  profileImageUrl: null, coverImageUrl: null, artworkCount: ARTWORKS.length,
};
const BLOG = {
  id: 'smoke-blog', authorId: 'smoke-artist', authorName: 'Asha Smoke', title: 'Notes from a fixture studio',
  slug: 'smoke-post', excerpt: 'A short fixture excerpt.', body: 'The first fixture paragraph.',
  coverImageUrl: null, status: 'accepted', decisionNote: null, submittedAt: '2026-01-01T00:00:00.000Z',
  decidedAt: '2026-01-02T00:00:00.000Z', publishedAt: '2026-01-02T00:00:00.000Z',
};

function listing(params) {
  const categories = params.get('category')?.split(',');
  const artworks = ARTWORKS.filter((a) => !categories || categories.includes(a.category));
  return {
    artworks, total: artworks.length, page: 1, pageSize: Number(params.get('pageSize') || 20),
    facets: {
      categories: ['painting', 'sculpture'], mediums: ['Bronze', 'Oil'], rarities: [], rarityCounts: {},
      locations: ['Pune'], artists: [{ id: ARTIST.id, name: ARTIST.name }],
      priceRangePaise: { min: 2_500_000, max: 2_500_000 },
    },
  };
}

function route(pathname, params) {
  if (pathname === '/health') return { ok: true };
  if (pathname === '/v1/artworks') return listing(params);
  if (pathname === '/v1/artists') return { artists: [ARTIST] };
  if (pathname === `/v1/artists/${ARTIST.id}`) return ARTIST;
  if (pathname === `/v1/artists/${ARTIST.id}/artworks`) return { artworks: ARTWORKS };
  if (pathname === '/v1/blogs') return { blogs: [BLOG] };
  if (pathname === `/v1/blogs/${BLOG.slug}`) return BLOG;
  if (pathname === '/v1/pricing-rules') return { rates: null };
  const reservation = pathname.match(/^\/v1\/artworks\/([^/]+)\/reservation$/);
  if (reservation) return { reserved: false, heldByCustomerId: null, expiresAt: null, secondsRemaining: 0 };
  return [...ARTWORKS, WITH_PHOTO].find((a) => pathname === `/v1/artworks/${a.id}`);
}

createServer((req, res) => {
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  if (req.method === 'OPTIONS') return res.writeHead(204, headers).end();
  const url = new URL(req.url, 'http://mock');
  // Every page asks for the visitor's cart and profile; signed out, the real API says 401.
  if (/^\/v1\/(me|auth)\//.test(url.pathname)) {
    res.writeHead(401, { ...headers, 'content-type': 'application/json' });
    return res.end(JSON.stringify({ code: 'unauthorized', title: 'Sign in required' }));
  }
  const body = req.method === 'GET' ? route(url.pathname, url.searchParams) : undefined;
  if (!body) console.warn(`[mock-api] no fixture: ${req.method} ${url.pathname}`);
  res.writeHead(body ? 200 : 404, { ...headers, 'content-type': 'application/json' });
  res.end(JSON.stringify(body ?? { code: 'not_found', title: 'Not found' }));
}).listen(PORT, '127.0.0.1');
