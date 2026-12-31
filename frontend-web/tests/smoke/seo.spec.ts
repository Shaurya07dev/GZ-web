import { expect, test } from '@playwright/test';

// Reads the served HTML, which is what crawlers and link previews see.
for (const path of ['/', '/marketplace', '/about', '/faq']) {
  test(`search tags on ${path}`, async ({ request }) => {
    const html = await (await request.get(path)).text();
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    expect(new URL(canonical!).pathname).toBe(path);
    expect(html).toMatch(/<meta property="og:image" content="https?:\/\/[^"]+opengraph-image/);
    expect(html).toMatch(/<meta name="description" content="[^"]{50,}/);
  });
}

test('home has organisation data, marketplace has its own title', async ({ request }) => {
  expect(await (await request.get('/')).text()).toContain('"@type":"Organization"');
  expect(await (await request.get('/marketplace')).text()).toContain('<title>Buy Original Art Online | GalleryZone</title>');
});

test('artwork, artist and blog pages carry their own data', async ({ request }) => {
  const list = await (await request.get('/sitemap.xml')).text();
  for (const [section, type] of [['marketplace', 'Product'], ['artists', 'Person'], ['blogs', 'BlogPosting']]) {
    const path = list.match(new RegExp(`<loc>[^<]*?(/${section}/[^<]+)</loc>`))?.[1];
    const html = await (await request.get(path!)).text();
    expect(html).toContain(`"@type":"${type}"`);
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]*${path}"`));
  }
});

// The lists load in the browser too; these fail if the server stops sending them.
test('list pages send their items in the first HTML', async ({ request }) => {
  for (const [path, link] of [['/marketplace', '/marketplace/'], ['/artists', '/artists/'], ['/blogs', '/blogs/']]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toMatch(new RegExp(`<a[^>]*href="${link}[^"]+"`));
    expect(html, path).toMatch(/<h1[ >]/);
  }
});

test('contact form and FAQ answers are in the first HTML', async ({ request }) => {
  expect(await (await request.get('/contact')).text()).toMatch(/<h1[ >]/);
  // An answer is present although its question is still closed.
  expect(await (await request.get('/faq')).text()).toMatch(/<div[^>]*accordion-content[^>]*><div[^>]*><p>[^<]{40,}/);
});

test('a blog post that does not exist is a real 404', async ({ request }) => {
  expect((await request.get('/blogs/no-such-post')).status()).toBe(404);
});

// The Firebase sign-in SDK is heavy, and only signed-in people need it. Links to
// /login and /register must keep prefetch={false} or this brings it back.
test('signed-out visitors do not download the Firebase SDK', async ({ page }) => {
  for (const path of ['/', '/marketplace', '/faq']) {
    const scripts: Promise<string>[] = [];
    page.on('response', (r) => { if (/\.js(\?|$)/.test(r.url())) scripts.push(r.text().catch(() => '')); });
    await page.goto(path, { waitUntil: 'networkidle' });
    expect((await Promise.all(scripts)).some((s) => s.includes('identitytoolkit')), path).toBe(false);
  }
});
