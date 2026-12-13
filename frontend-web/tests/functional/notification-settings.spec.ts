import { test, expect } from '@playwright/test';
import { signInAs, type SessionRole } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';

// Every role has its own notification settings page, reached from the bell. The API is stubbed.

const PAGES: Array<{ role: SessionRole; section: string }> = [
  { role: 'customer', section: 'account' },
  { role: 'artist', section: 'dashboard' },
  { role: 'aggregator', section: 'aggregator' },
  { role: 'admin', section: 'admin' },
];

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, PATCH, OPTIONS',
};

for (const { role, section } of PAGES) {
  const path = `/${section}/notifications`;

  test(`${path} sends a signed-out visitor to sign in`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
  });

  test(`${role}: the bell leads to the toggles, and a change is saved`, async ({ page, baseURL }) => {
    let prefs = { abandonedCart: true, marketing: false, weeklyDigest: false, pushEnabled: true };
    const patches: unknown[] = [];
    await page.route('**/v1/**', (route) => route.abort());
    const json = (pattern: string, body: () => unknown) =>
      page.route(pattern, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body()) }),
      );
    await json('**/v1/auth/me', () => ({ uid: 'u1', role, status: 'active', name: 'Test Person', email: 't@example.in', phone: null, roleGrants: [] }));
    await json('**/v1/notifications', () => ({ items: [], unreadCount: 0 }));
    await json('**/v1/account/notifications/preferences', () => prefs);
    await page.route('**/v1/account/notifications/preferences', (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      patches.push(route.request().postDataJSON());
      prefs = { ...prefs, ...route.request().postDataJSON() };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(prefs) });
    });
    await dismissCookieConsent(page);
    await signInAs(page.context(), role, baseURL!);

    await page.goto(`/${section}/settings`);
    await page.getByRole('button', { name: 'Notifications', exact: true }).filter({ visible: true }).click();
    await page.getByRole('link', { name: 'Notification settings' }).click();
    await expect(page).toHaveURL(path);

    const news = page.getByRole('checkbox', { name: /News and announcements/ });
    await expect(news).not.toBeChecked();
    await news.click();
    await expect(news).toBeChecked();
    expect(patches).toEqual([{ marketing: true }]);
  });
}
