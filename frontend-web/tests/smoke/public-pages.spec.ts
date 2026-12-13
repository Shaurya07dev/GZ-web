import { test, expect, type Page } from '@playwright/test';
import { dismissCookieConsent } from '../support/settle';

// The public pages a visitor or a search engine can reach, rendered against the
// fixtures in tests/support/mock-api.mjs. No sign-in.

let pageErrors: string[];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await dismissCookieConsent(page);
});

test.afterEach(() => {
  expect(pageErrors, 'uncaught page errors').toEqual([]);
});

async function open(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
}

// The dev server compiles a route on first visit, which outlasts the default wait.
const FIRST_VISIT = { timeout: 30_000 };

const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name }).first();
const cards = (page: Page, id: string) => page.locator(`a[href="/marketplace/${id}"]`);

test('home renders', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('marketplace lists artworks, and the category filter narrows them', async ({ page }) => {
  await open(page, '/marketplace');
  await expect(cards(page, 'smoke-painting').first()).toBeVisible();
  await expect(cards(page, 'smoke-sculpture').first()).toBeVisible();

  await page.getByRole('region', { name: 'Category' }).getByText('Sculpture', { exact: true }).click();
  await expect(cards(page, 'smoke-painting')).toHaveCount(0);
  await expect(cards(page, 'smoke-sculpture').first()).toBeVisible();
});

// Choosing a filter does not rewrite the address; a ?category= link applies one.
test('a marketplace category link opens already filtered', async ({ page }) => {
  await open(page, '/marketplace?category=sculpture');
  await expect(cards(page, 'smoke-sculpture').first()).toBeVisible();
  await expect(cards(page, 'smoke-painting')).toHaveCount(0);
});

test('artwork detail renders', async ({ page }) => {
  await open(page, '/marketplace/smoke-painting');
  await expect(heading(page, 'Monsoon Fixture')).toBeVisible();
});

test('artists list links to an artist profile', async ({ page }) => {
  await open(page, '/artists');
  await page.locator('a[href="/artists/smoke-artist"]').first().click();
  await expect(page).toHaveURL(/\/artists\/smoke-artist$/, FIRST_VISIT);
  await expect(heading(page, 'Asha Smoke')).toBeVisible();
  await expect(page.getByText('Fixture biography.')).toBeVisible();
});

test('blogs list links to a post', async ({ page }) => {
  await open(page, '/blogs');
  await page.locator('a[href="/blogs/smoke-post"]').first().click();
  await expect(page).toHaveURL(/\/blogs\/smoke-post$/, FIRST_VISIT);
  await expect(heading(page, 'Notes from a fixture studio')).toBeVisible();
  await expect(page.getByText('The first fixture paragraph.')).toBeVisible();
});

test('sign-in page renders', async ({ page }) => {
  await open(page, '/login');
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
});

for (const [path, title] of [
  ['/terms', 'Terms & Conditions'],
  ['/privacy', 'Privacy Policy'],
  ['/cookies', 'Cookie Policy'],
  ['/artist-terms', 'Artist Terms & Conditions'],
  ['/aggregator-terms', 'Aggregator Terms & Conditions'],
  ['/account-deletion', 'Delete your GalleryZone account'],
] as const) {
  test(`${path} renders`, async ({ page }) => {
    await open(page, path);
    await expect(heading(page, title)).toBeVisible();
  });
}

test('robots.txt points crawlers at the sitemap', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/Disallow: \/admin[\s\S]*Sitemap: https?:\/\/\S+\/sitemap\.xml/);
});

test('sitemap.xml lists static and dynamic pages', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.status()).toBe(200);
  const xml = await response.text();
  for (const path of ['/marketplace', '/terms', '/marketplace/smoke-painting', '/artists/smoke-artist', '/blogs/smoke-post']) {
    expect(xml, path).toContain(`${path}</loc>`);
  }
});

test('an unknown address gets the 404 page', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByText('404', { exact: true })).toBeVisible();
});
