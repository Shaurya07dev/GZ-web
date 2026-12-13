import { test, expect, type Page } from '@playwright/test';
import { signInAs } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';

// Phase 6 functional testing: mobile navigation. Every assertion here
// checks resulting STATE (URL changed, drawer closed/open, right links
// present) — not just "the click didn't throw". Real selectors only,
// confirmed live via ariaSnapshot/getBoundingClientRect before being
// written here, not guessed:
//   - public SiteHeader: a role="dialog" full-screen drawer (Radix/base-ui
//     Dialog), "Open menu" trigger, "Close" button inside.
//   - portal shells: see the note above their tests.

const MOBILE = { width: 390, height: 844 };

test.describe('Mobile nav — public SiteHeader drawer', () => {
  test('closed by default, opens on trigger, shows expected links', async ({ page }) => {
    await dismissCookieConsent(page);
    await page.setViewportSize(MOBILE);
    await page.goto('/marketplace');

    await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeHidden();

    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(drawer).toBeVisible();

    // A representative sample of what the drawer must carry, not every link.
    await expect(drawer.getByRole('link', { name: 'Artists' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'About' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Sign In' })).toBeVisible();
  });

  test('clicking a nav link navigates and closes the drawer', async ({ page }) => {
    await dismissCookieConsent(page);
    await page.setViewportSize(MOBILE);
    await page.goto('/marketplace');

    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('dialog', { name: 'Navigation menu' }).getByRole('link', { name: 'Artists', exact: true }).click();

    await expect(page).toHaveURL(/\/artists$/);
    await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeHidden();
  });

  test('close button dismisses the drawer without navigating', async ({ page }) => {
    await dismissCookieConsent(page);
    await page.setViewportSize(MOBILE);
    await page.goto('/marketplace');

    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(drawer).toBeVisible();

    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/marketplace$/);
  });
});

// Each shell has its own mobile navigation: the aggregator an off-canvas
// <aside>, the artist a dialog drawer, the collector the site's bottom bar.
async function openOnPhone(page: Page, role: 'artist' | 'customer' | 'aggregator', baseURL: string, path: string) {
  await signInAs(page.context(), role, baseURL);
  await dismissCookieConsent(page);
  await page.setViewportSize(MOBILE);
  await page.goto(path);
}

test.describe('Mobile nav — DashboardShell (artist)', () => {
  test('drawer closed by default, opens on trigger, closes on nav', async ({ page, baseURL }) => {
    await openOnPhone(page, 'artist', baseURL!, '/dashboard');
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(drawer).toBeHidden();

    await page.getByRole('button', { name: 'Open menu' }).click();
    await drawer.getByRole('link', { name: 'My Artworks', exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard\/artworks$/);
    await expect(drawer).toBeHidden();
  });

  test('close (X) button dismisses the drawer without navigating', async ({ page, baseURL }) => {
    await openOnPhone(page, 'artist', baseURL!, '/dashboard');
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await page.getByRole('button', { name: 'Open menu' }).click();
    await drawer.getByRole('button', { name: 'Close menu' }).click();

    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});

test.describe('Mobile nav — AccountShell (customer)', () => {
  test('no sidebar on a phone; the bottom bar navigates', async ({ page, baseURL }) => {
    await openOnPhone(page, 'customer', baseURL!, '/account');
    await expect(page.locator('aside')).toBeHidden();

    await page.getByRole('navigation', { name: 'Bottom navigation' }).getByRole('link', { name: 'Collection' }).click();

    await expect(page).toHaveURL(/\/account\/collection$/);
  });

  test('the More sheet reaches the rest of the account', async ({ page, baseURL }) => {
    await openOnPhone(page, 'customer', baseURL!, '/account');
    await page.getByRole('button', { name: /^More/ }).click();
    await page.getByRole('dialog').getByText('Orders', { exact: true }).click();

    await expect(page).toHaveURL(/\/account\/orders$/);
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});

test.describe('Mobile nav — AggregatorShell (aggregator)', () => {
  test('sidebar off-canvas by default, slides in on trigger, closes on nav', async ({ page, baseURL }) => {
    await openOnPhone(page, 'aggregator', baseURL!, '/aggregator/dashboard');
    const left = () => page.locator('aside').evaluate((el) => el.getBoundingClientRect().left);
    expect(await left(), 'sidebar must start off-screen on mobile').toBeLessThan(0);

    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect.poll(left, { message: 'sidebar must be on-screen after opening' }).toBe(0);

    await page.locator('aside').getByRole('link', { name: 'My Inventory', exact: true }).click();
    await expect(page).toHaveURL(/\/aggregator\/collection$/);
    await expect.poll(left, { message: 'sidebar must close again after navigating' }).toBeLessThan(0);
  });

  test('close (X) button dismisses the sidebar without navigating', async ({ page, baseURL }) => {
    await openOnPhone(page, 'aggregator', baseURL!, '/aggregator/dashboard');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.locator('aside').first()).toBeInViewport();

    // Two elements share the "Close menu" label (the full-screen backdrop
    // button and the in-sidebar X) — scope to the sidebar's own button.
    await page.locator('aside').getByRole('button', { name: 'Close menu' }).click();
    await expect(page.locator('aside').first()).not.toBeInViewport();
    await expect(page).toHaveURL(/\/aggregator\/dashboard$/);
  });
});
