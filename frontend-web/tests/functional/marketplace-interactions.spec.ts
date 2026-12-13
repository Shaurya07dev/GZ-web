import { test, expect, type Page } from '@playwright/test';
import { signInAs } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';

// Phase 6 functional testing: artwork detail page interactions. Two real
// findings while discovering these selectors, worth recording so the next
// person doesn't repeat the confusion: (1) "Add to wishlist" (icon-only,
// exact accessible name) matches 3 elements on this page — the related-
// artworks rail's card toggles, not the main artwork's own action, which
// is a *text* button labeled "Wishlist" (`aria-pressed` toggling to
// "Wishlisted"). (2) The header also has an icon-only "Wishlist" button
// (links to /account/wishlist) with no visible text — `exact: true` +
// `hasText` together uniquely resolve to the main panel's button and
// exclude both of those.

/** A click before the page is interactive, or before the saved list arrives, is lost or overwritten. */
async function openWithWishlistLoaded(page: Page) {
  const loaded = page.waitForResponse((r) => r.url().endsWith('/v1/me/wishlist'));
  await page.goto('/marketplace/fixture-with-photo');
  await loaded;
}

test('image lightbox: opens on "View full size", closes on Escape', async ({ page }) => {
  await dismissCookieConsent(page);
  await page.goto('/marketplace/fixture-with-photo');

  const dialog = page.getByRole('dialog', { name: /Full size view/ });
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'View full size' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('image lightbox: closes on its own Close button', async ({ page }) => {
  await dismissCookieConsent(page);
  await page.goto('/marketplace/fixture-with-photo');

  await page.getByRole('button', { name: 'View full size' }).click();
  const dialog = page.getByRole('dialog', { name: /Full size view/ });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('wishlist toggle on the main artwork reflects real state, not just a click', async ({ page, context, baseURL }) => {
  await dismissCookieConsent(page);
  await signInAs(context, 'customer', baseURL!);
  const saved = new Set<string>();
  const json = { status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } };
  await page.route('**/v1/me/wishlist', (route) =>
    route.fulfill({ ...json, body: JSON.stringify({ entries: [...saved].map((artworkId) => ({ artworkId, addedAt: '2026-01-01T00:00:00.000Z' })) }) }),
  );
  await page.route('**/v1/me/wishlist/items**', (route) => {
    if (route.request().method() === 'DELETE') saved.clear();
    else saved.add('fixture-with-photo');
    return route.fulfill({ ...json, body: '{}' });
  });
  await openWithWishlistLoaded(page);

  const wishlistBtn = page.getByRole('button', { name: 'Wishlist', exact: true }).filter({ hasText: 'Wishlist' });
  await expect(wishlistBtn).toHaveAttribute('aria-pressed', 'false');

  await wishlistBtn.click();
  await expect(page.getByRole('button', { name: 'Wishlisted' })).toHaveAttribute('aria-pressed', 'true');

  // Toggling back off actually works too, not a one-way action.
  await page.getByRole('button', { name: 'Wishlisted' }).click();
  await expect(wishlistBtn).toHaveAttribute('aria-pressed', 'false');
});

test('signed out, the wishlist button asks the visitor to sign in', async ({ page }) => {
  await dismissCookieConsent(page);
  await openWithWishlistLoaded(page);

  const wishlistBtn = page.getByRole('button', { name: 'Wishlist', exact: true }).filter({ hasText: 'Wishlist' });
  await wishlistBtn.click();

  await expect(page.getByText('Sign in to save pieces to your wishlist')).toBeVisible();
  await expect(wishlistBtn).toHaveAttribute('aria-pressed', 'false');
});
