import { test, expect, type Page } from '@playwright/test';
import { dismissCookieConsent } from '../support/settle';

// Phase 6 functional testing: login and register forms — the actual
// conversion funnel. Sign-in is Firebase in the browser and the profile comes
// from the API; both are stubbed here, so nothing real is signed into.
//
// The email field uses pressSequentially(), not fill(): confirmed live
// that WebKit silently drops fill()'s value on this specific input
// (empty afterward, no error) while real keystroke-by-keystroke typing
// works correctly on all three engines — a Playwright/WebKit quirk with
// this input, not an app bug (a real person typing their email in Safari
// is unaffected, only scripted value-injection is).

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

/** An unsigned token the Firebase SDK can decode; nothing verifies it here. */
const idToken = () => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: 'none' })}.${part({ sub: 'u1', user_id: 'u1', iat: now, auth_time: now, exp: now + 3600 })}.x`;
};

/** Firebase sign-in plus the API profile for an artist. `password` other than this one is refused. */
async function stubSignIn(page: Page, password = 'password123') {
  await page.route('https://identitytoolkit.googleapis.com/**', (route) => {
    const url = route.request().url();
    if (url.includes(':signInWithPassword')) {
      return route.request().postDataJSON().password === password
        ? route.fulfill(json({ localId: 'u1', email: 'artist@example.com', idToken: idToken(), refreshToken: 'r', expiresIn: '3600' }))
        : route.fulfill(json({ error: { code: 400, message: 'INVALID_LOGIN_CREDENTIALS' } }, 400));
    }
    return route.fulfill(json({ users: [{ localId: 'u1', email: 'artist@example.com', emailVerified: true }] }));
  });
  await page.route('**/v1/auth/me', (route) =>
    route.fulfill(json({ uid: 'u1', role: 'artist', status: 'active', name: 'Test Artist', email: 'artist@example.com', phone: null, roleGrants: [] })),
  );
}

test.describe('Login form', () => {
  test('valid credentials sign in; an artist lands on the marketplace', async ({ page }) => {
    await dismissCookieConsent(page);
    await stubSignIn(page);
    await page.goto('/login');

    await page.getByRole('combobox', { name: 'Email Address' }).pressSequentially('artist@example.com');
    await page.getByRole('textbox', { name: 'Password' }).fill('password123');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.waitForURL(/\/marketplace$/); // deliberate: a returning artist starts on the marketplace
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === 'gz_session')?.value).toBe('artist');
  });

  // The Firebase SDK is loaded on demand (lib/id-token.ts): the token must be sent
  // straight after signing in, and again on a public page after a reload.
  test('API requests carry the ID token after sign-in and after a reload', async ({ page }) => {
    await dismissCookieConsent(page);
    await stubSignIn(page);
    await page.goto('/login');
    await page.getByRole('combobox', { name: 'Email Address' }).pressSequentially('artist@example.com');
    await page.getByRole('textbox', { name: 'Password' }).fill('password123');

    // The page may still be asking who a signed-out visitor is, which has no token; only what follows sign-in counts.
    let signedIn = false;
    page.on('response', (r) => { if (r.url().includes(':signInWithPassword')) signedIn = true; });
    const firstMe = page.waitForRequest((r) => signedIn && r.url().endsWith('/v1/auth/me') && r.method() === 'GET');
    await page.getByRole('button', { name: 'Sign in' }).click();
    expect((await firstMe).headers().authorization).toMatch(/^Bearer /);
    await page.waitForURL(/\/marketplace$/);

    const afterReload = page.waitForRequest((r) => r.url().includes('/v1/') && r.method() === 'GET' && Boolean(r.headers().authorization));
    await page.reload();
    expect((await afterReload).headers().authorization).toMatch(/^Bearer /);
  });

  test('password show/hide toggle actually changes the input type', async ({ page }) => {
    await dismissCookieConsent(page);
    await page.goto('/login');

    const pwField = page.getByRole('textbox', { name: 'Password' });
    await pwField.fill('password123');
    await expect(pwField).toHaveAttribute('type', 'password');

    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(pwField).toHaveAttribute('type', 'text');
  });

  test('a wrong password produces a real error and blocks sign-in', async ({ page }) => {
    await dismissCookieConsent(page);
    await stubSignIn(page);
    await page.goto('/login');

    await page.getByRole('combobox', { name: 'Email Address' }).pressSequentially('artist@example.com');
    await page.getByRole('textbox', { name: 'Password' }).fill('wrong-password1');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('Invalid email or password')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('Register form', () => {
  test('empty submit shows field-specific validation, not a silent no-op', async ({ page }) => {
    await dismissCookieConsent(page);
    await page.goto('/register?role=artist');

    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByText('Name is too short')).toBeVisible();
    await expect(page.getByText('Invalid email address')).toBeVisible();
    await expect(page.getByText('Enter a 10-digit phone number')).toBeVisible();
    await expect(page.getByText('At least 8 characters', { exact: true })).toBeVisible();
    await expect(page.getByText('You must accept the Terms')).toBeVisible();
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(4);
    await expect(page).toHaveURL(/\/register/);
  });

  test('valid submission creates the account and moves on to email verification', async ({ page }) => {
    await dismissCookieConsent(page);
    await stubSignIn(page);
    let registered: Record<string, unknown> | null = null;
    await page.route('**/v1/auth/register', (route) => {
      registered = route.request().postDataJSON();
      return route.fulfill(json({ uid: 'u1' }));
    });
    await page.route('**/v1/auth/email-otp/send', (route) => route.fulfill(json({ accepted: true }, 202)));
    await page.goto('/register?role=artist');

    await page.getByRole('textbox', { name: 'Full name' }).fill('Test Artist Name');
    await page.getByRole('combobox', { name: 'Email Address' }).pressSequentially('artist@example.com');
    await page.getByRole('textbox', { name: 'Phone number' }).fill('9876543210');
    await page.getByRole('textbox', { name: 'Password' }).fill('password123');
    await page.getByRole('checkbox', { name: 'I agree to the Terms & Conditions' }).click();
    await page.getByRole('button', { name: 'Create account' }).click();

    await page.waitForURL(/\/onboarding\/verify\?email=artist%40example\.com&role=artist/);
    expect(registered).toMatchObject({ email: 'artist@example.com', name: 'Test Artist Name', role: 'artist' });
  });
});
