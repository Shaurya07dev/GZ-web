import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { signInAs } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';

// Phase 6 functional testing: the full checkout funnel — the highest-value
// flow in the app. Three wizard steps (Address -> Review -> Confirm), then an
// in-place "Order placed" success state (no URL redirect). The artwork comes
// from the fixture API; the collector's address, quote and order are stubbed.

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

const quote = {
  artworkId: 'smoke-painting', displayPricePaise: 2_500_000, gstPaise: 119_048, gstRate: 0.05,
  convenienceFeePaise: 0, convenienceGstPaise: 0, deliveryChargePaise: 90_000, totalPaise: 2_590_000,
};
const order = {
  id: 'o1', artworkId: 'smoke-painting', customerId: 'u1', addressId: 'ad1', displayPricePaise: 2_500_000, gstPaise: 119_048,
  deliveryChargePaise: 90_000, convenienceFeePaise: 0, totalPaise: 2_590_000, status: 'paid', rateConfigVersionId: 'v1',
  createdAt: '2026-01-01T00:00:00.000Z', payment: { method: 'simulated', providerPaymentId: 'sim_1', status: 'captured' },
};

async function openCheckout(page: Page, context: BrowserContext, baseURL: string) {
  await dismissCookieConsent(page);
  await signInAs(context, 'customer', baseURL);
  await page.route('**/v1/account/addresses', (route) =>
    route.fulfill(json([{ id: 'ad1', line1: '12 MG Road', line2: null, city: 'Bengaluru', state: 'Karnataka', pincode: '560001', isDefault: false }])),
  );
  await page.route(/\/v1\/(artworks\/smoke-painting|orders)\/quote/, (route) => route.fulfill(json(quote)));
  await page.route('**/v1/orders', (route) => route.fulfill(json({ orderId: 'o1', totalPaise: quote.totalPaise })));
  await page.route('**/v1/orders/o1', (route) => route.fulfill(json(order)));
  await page.route('**/v1/orders/o1/payment/session', (route) => route.fulfill(json({ mode: 'simulated' })));
  await page.route('**/v1/orders/o1/simulate-payment', (route) => route.fulfill(json({})));
  await page.goto('/checkout?artworkId=smoke-painting');
}

test('full checkout: address -> review -> confirm -> pay -> order placed', async ({ page, context, baseURL }) => {
  await openCheckout(page, context, baseURL!);

  // Step 1: Address — can't proceed without picking one.
  await expect(page.getByRole('button', { name: 'Continue to review' })).toBeDisabled();
  await page.getByRole('radio', { name: /12 MG Road/ }).click();
  const continueToReview = page.getByRole('button', { name: 'Continue to review' });
  await expect(continueToReview).toBeEnabled();
  await continueToReview.click();

  // Step 2: Review — real order total must be present, not just a heading.
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible();
  await expect(page.getByText('Monsoon Fixture').first()).toBeVisible();
  await expect(page.getByText('₹25,900').first()).toBeVisible(); // Total
  await page.getByRole('button', { name: 'Continue to confirm' }).click();

  // Step 3: Confirm. In simulated mode (PAYMENTS_MODE=simulated on the API)
  // there is no gateway and no dialog — paying calls simulate-payment
  // straight through. The gateway's own modal is covered where it is faked,
  // in aggregator-money.spec.ts.
  await expect(page.getByRole('heading', { name: 'Ready to place your order' })).toBeVisible();
  await page.getByRole('button', { name: /^Pay ₹/ }).click();

  // Completing payment shows an in-place success state — no URL change,
  // confirmed live (this isn't a missed redirect, it's how the flow works).
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('₹25,900')).toBeVisible();
  await expect(page.getByText(/simulated payment/)).toBeVisible();
  await expect(page).toHaveURL(/\/checkout/);
});

test('checkout wizard: Back button returns to the previous step without losing the address', async ({ page, context, baseURL }) => {
  await openCheckout(page, context, baseURL!);

  await page.getByRole('radio', { name: /12 MG Road/ }).click();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible();

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Where should we deliver this?' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /12 MG Road/ })).toBeChecked();
});
