import { test, expect, type Page } from '@playwright/test';
import { signInAs } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';
import { AGGREGATOR_MOU_VERSION } from '../../features/aggregator/aggregator-mou-data';

// The aggregator money flow as the client set it (30 Sep 2026): the aggregator
// prices a piece only when reserving in month 1, GST and a signed MOU are
// required before reserving, a piece can be kept past its 30 days only by
// asking GalleryZone, and returned pieces leave My Inventory. The API is
// stubbed, so this covers what the screens show and send; the arithmetic
// itself is covered by backend/packages/domain/src/pricing.check.ts.

const CORS = { 'access-control-allow-origin': '*' };
const AS_OF = '2026-09-30T06:00:00.000Z';

async function json(page: Page, pattern: string, body: unknown, method?: string) {
  await page.route(pattern, (route) => {
    if (method && route.request().method() !== method) return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  });
}

/**
 * A reservation paid in simulated mode: an intent is created, then verified into a
 * holding. Returns the bodies the page sent to create the intent.
 */
async function stubReservation(page: Page, holding: { id: string }) {
  const created: unknown[] = [];
  await page.route('**/v1/aggregator/reservation-intents', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    created.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ mode: 'simulated', intentId: `ri-${holding.id}`, amountPaise: 900_000 }),
    });
  });
  await json(page, `**/v1/aggregator/reservation-intents/ri-${holding.id}/verify`, { status: 'finalized', holdingId: holding.id }, 'POST');
  await json(page, `**/v1/aggregator/holdings/${holding.id}`, holding);
  return created;
}

const profile = (over: Record<string, unknown> = {}) => ({
  uid: 'u1', fullName: 'Anand Rao', email: 'anand@example.in', phone: '9876543210', role: 'aggregator', status: 'active',
  createdAt: '2026-01-10T00:00:00.000Z', bio: null, profileImageUrl: null, headline: 'Director', location: null, instagram: null,
  website: null, pan: null, gstin: '36ABCDE1234F1Z5', gstStatus: 'approved', aadhaarStatus: 'not_submitted', aadhaarMasked: null,
  bankAccountMasked: null, ifsc: null, pickupLine1: '12 Banjara Hills Road', pickupLine2: null, pickupCity: 'Hyderabad',
  pickupState: 'Telangana', pickupPincode: '500034', earningsAbove5L: false, socialProofVideoUrl: null, companyName: 'Rao Gallery', ...over,
});

const mou = (signed: boolean) => ({
  acceptance: signed
    ? { party: 'aggregator', version: AGGREGATOR_MOU_VERSION, signatureName: 'Anand Rao', signatureDataUrl: 'data:image/png;base64,AAAA', acceptedAt: AS_OF, parties: null }
    : null,
  draft: { version: AGGREGATOR_MOU_VERSION, parties: { party: {}, company: { name: null, designation: null } }, missing: [], asOf: AS_OF },
});

const artworkDto = (id: string, over: Record<string, unknown> = {}) => ({
  id, productCode: `GZ-${id}`, artistId: 'artist1', artistName: 'Meera Kulkarni', title: `Piece ${id}`, description: 'A piece.',
  category: 'Abstract', medium: 'Oil on canvas', dimensions: '24 x 36 in', yearCreated: 2024, images: [], displayPricePaise: 13_650_000,
  insured: true, status: 'marketplace', listingType: 'marketplace_and_aggregator', rarityType: null, coaCertificateNumber: null,
  coaIssuedAt: null, createdAt: '2026-09-01T00:00:00.000Z', artistLocation: 'Hyderabad', sizeBand: 'medium', ...over,
});

// ₹1,00,000 artist price. Month 1: GalleryZone's price ₹1,30,000 before GST,
// ₹1,36,500 with it, advance 5% of the price, delivery ₹2,500.
const monthOne = {
  month: 1, sellingPricePaise: 13_000_000, offerPricePaise: 13_650_000, standardPricePaise: 13_650_000, monthlyReductionPaise: 0,
  marketplacePricePaise: 13_650_000, canSetPrice: true, gstRate: 0.05, priceWarnFromPaise: 26_000_000, advancePaise: 650_000,
  advanceRate: 0.05, advanceBasePaise: 13_000_000, advanceBasis: 'selling_price', daysLeftInListing: 180, deliveryChargePaise: 250_000,
  payablePaise: 900_000,
};
// Month 2: GalleryZone's price steps down 2% of the artist price, and the
// advance is 5% of the artist price, whatever anyone charges.
const monthTwo = {
  ...monthOne, month: 2, sellingPricePaise: 12_800_000, offerPricePaise: 13_440_000, monthlyReductionPaise: 210_000,
  canSetPrice: false, priceWarnFromPaise: null, advancePaise: 500_000, advanceBasePaise: 10_000_000, advanceBasis: 'artist_price',
  payablePaise: 750_000,
};
const listed = (id: string, offer: object, over: Record<string, unknown> = {}) => ({ ...artworkDto(id, over), offer: { artworkId: id, ...offer } });

const DAY = 86_400_000;
const holdingDto = (id: string, artworkId: string, over: Record<string, unknown> = {}) => ({
  id, artworkId, artwork: artworkDto(artworkId), cycleMonth: 1, advancePercent: 5, advancePaise: 650_000, deliveryDepositPaise: 250_000,
  displayPricePaise: 13_650_000, assignmentSource: 'self_reserved', assignedAt: new Date(Date.now() - 20 * DAY).toISOString(),
  expiresAt: new Date(Date.now() + 10 * DAY).toISOString(), windowExtended: false, status: 'reserved', returnedAt: null,
  appreciated: false, priceWarning: false, extensionRequest: null, ...over,
});

interface Stub {
  gstStatus?: string;
  mouSigned?: boolean;
  inventory?: unknown[];
  holdings?: unknown[];
}

async function open(page: Page, baseURL: string, stub: Stub = {}) {
  // Anything not stubbed below fails fast instead of reaching a real API.
  await page.route('**/v1/**', (route) => route.abort());
  await dismissCookieConsent(page);
  // The first-visit walkthrough would sit over every screen below.
  await page.addInitScript(() => window.localStorage.setItem('gz_tour_completed_aggregator', 'seen'));
  await signInAs(page.context(), 'aggregator', baseURL);
  await json(page, '**/v1/auth/me', { uid: 'u1', role: 'aggregator', status: 'active', name: 'Anand Rao', email: 'anand@example.in', phone: '9876543210', roleGrants: [] });
  await json(page, '**/v1/me/profile', profile({ gstStatus: stub.gstStatus ?? 'approved' }));
  await json(page, '**/v1/aggregator/mou', mou(stub.mouSigned ?? true));
  await json(page, '**/v1/aggregator/inventory', { artworks: stub.inventory ?? [] });
  // Audit 12.2 — this mock fakes a fat balance that the real ledger
  // wouldn't carry. It's fine for exercising the reservation UI's
  // number-rendering (what this file tests), but it does NOT prove the
  // ledger actually credits the aggregator with that amount — a
  // separate E2E test (audit 12.1, still open) hitting the real
  // backend + emulator is the one that would catch "the ledger stayed
  // empty." Leave the stub so these UI tests keep working, flag it so
  // the gap isn't invisible.
  await json(page, '**/v1/aggregator/wallet', { accountType: 'aggregator_payable', balancePaise: 5_000_000, heldPaise: 0 });
  await json(page, '**/v1/aggregator/wallet/transactions', { transactions: [] });
  await json(page, '**/v1/aggregator/holdings', { holdings: stub.holdings ?? [] }, 'GET');
}

/** The breakdown row whose label reads `label`. */
const row = (page: Page, label: string | RegExp) =>
  page.getByText(label, { exact: typeof label === 'string' }).locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');

test('month 1: the aggregator sets the price and every figure follows it', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, { inventory: [listed('a1', monthOne)] });
  const created = await stubReservation(page, holdingDto('h1', 'a1', { displayPricePaise: 15_750_000 }));
  await page.goto('/aggregator/inventory/a1/reserve');

  // It starts at GalleryZone's price, with GalleryZone's own numbers.
  const price = page.getByLabel('Your selling price, before GST (₹)');
  await expect(price).toHaveValue('130000');
  await expect(row(page, 'What customers see')).toContainText('₹1,36,500');
  await expect(row(page, 'Advance (5%)')).toContainText('₹6,500');

  // The client's own example: sell at ₹1,50,000 before GST.
  await price.fill('150000');
  await expect(row(page, 'What customers see')).toContainText('₹1,57,500');
  await expect(row(page, /^GST \(5%\)$/)).toContainText('₹7,500');
  await expect(row(page, /^Artist.s price$/)).toContainText('₹1,00,000');
  // Bug #93 revert (23 Dec 2026): the 2% aggregator convenience fee that
  // skewed the split to 89/11 is now 0, so the on-screen "80% / 20%" labels
  // are arithmetically true — markup ₹50,000 splits cleanly into ₹40,000
  // for GalleryZone and ₹10,000 for the aggregator.
  await expect(row(page, /GalleryZone \(80% of the markup\)/)).toContainText('₹40,000');
  await expect(row(page, /Your commission if it sells here \(20%\)/)).toContainText('₹10,000');
  await expect(row(page, 'Advance (5%)')).toContainText('₹7,500');
  await expect(row(page, 'Pay now through Razorpay')).toContainText('₹10,000');
  await expect(page.getByRole('status')).toHaveCount(0);

  // Below GalleryZone's price is refused before anything is sent.
  await price.fill('120000');
  await expect(page.getByText(/can.t be lower than GalleryZone.s price, ₹1,30,000/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Pay .* & reserve/ })).toBeDisabled();

  // Double GalleryZone's price still goes through: GalleryZone is told, the aggregator is too.
  await price.fill('260000');
  await expect(page.getByRole('status')).toContainText(/at least double/);
  await expect(page.getByRole('button', { name: /Pay .* & reserve/ })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('reserve-month-1-warning.png'), fullPage: true });

  await price.fill('150000');
  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();
  await page.waitForURL('**/aggregator/collection/h1');
  expect(created).toEqual([{ artworkId: 'a1', sellingPricePaise: 15_000_000, idempotencyKey: expect.any(String) }]);
});

test('later months: the price is GalleryZone’s and the advance is 5% of the artist price', async ({ page, baseURL }) => {
  await open(page, baseURL!, { inventory: [listed('a2', monthTwo)] });
  const created = await stubReservation(page, holdingDto('h2', 'a2', { cycleMonth: 2 }));
  await page.goto('/aggregator/inventory/a2/reserve');

  await expect(page.getByText('Price this month, before GST')).toBeVisible();
  await expect(page.getByLabel('Your selling price, before GST (₹)')).toHaveCount(0);
  await expect(row(page, 'Advance (5%)')).toContainText('₹5,000');
  await expect(page.getByText('of the artist price, ₹1,00,000')).toBeVisible();
  await expect(row(page, 'Pay now through Razorpay')).toContainText('₹7,500');

  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();
  await page.waitForURL('**/aggregator/collection/h2');
  // No price is sent for a month the aggregator doesn't price.
  expect(created).toEqual([{ artworkId: 'a2', idempotencyKey: expect.any(String) }]);
});

const GATES = [
  { name: 'no GST number yet', stub: { gstStatus: 'not_submitted' }, notice: 'Add your GST number to reserve artwork.', profileLink: true },
  { name: 'GST number under review', stub: { gstStatus: 'submitted' }, notice: 'Your GST number is being reviewed.', profileLink: false },
  { name: 'GST number rejected', stub: { gstStatus: 'rejected' }, notice: "Your GST number wasn't approved.", profileLink: true },
  { name: 'MOU not signed', stub: { mouSigned: false }, notice: 'Sign your Aggregator MOU to reserve artwork.', profileLink: true },
];
for (const gate of GATES) {
  test(`nothing can be reserved: ${gate.name}`, async ({ page, baseURL }) => {
    await open(page, baseURL!, { ...gate.stub, inventory: [listed('a1', monthOne)] });

    await page.goto('/aggregator/inventory');
    await expect(page.getByText(gate.notice)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to My Profile' })).toHaveCount(gate.profileLink ? 1 : 0);

    // Pressing Reserve explains why, in a popup, instead of doing nothing.
    await page.getByRole('button', { name: 'Reserve Artwork' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(gate.notice)).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Go to My Profile' })).toHaveCount(gate.profileLink ? 1 : 0);
    await expect(page).toHaveURL(/\/aggregator\/inventory$/);
    // The same wall stands on the reserve screen itself.
    await page.goto('/aggregator/inventory/a1/reserve');
    await expect(page.getByText(gate.notice)).toBeVisible();
    await expect(page.getByRole('button', { name: /Pay .* & reserve/ })).toBeDisabled();
  });
}

test('the grid says who sets the price, and suggests pieces like the ones already held', async ({ page, baseURL }) => {
  await open(page, baseURL!, {
    inventory: [
      listed('a1', monthOne, { title: 'Monsoon Study' }),
      listed('a2', monthTwo, { title: 'Tiny Harbour', category: 'Landscape', displayPricePaise: 1_000_000, sizeBand: 'small' }),
    ],
    holdings: [holdingDto('h1', 'held', { artwork: artworkDto('held', { title: 'Held Abstract' }) })],
  });
  await page.goto('/aggregator/inventory');

  await expect(page.getByText('Month 1 of 5 · you set the price')).toBeVisible();
  await expect(page.getByText('Month 2 of 5 · ₹2,100 off month 1')).toBeVisible();
  await expect(page.getByText('Fixed this month, incl. GST')).toBeVisible();

  // Same category, price and size as the held piece; the small landscape is none of those.
  const suggestions = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Suggested for you' }) });
  await expect(suggestions.getByText('Monsoon Study')).toBeVisible();
  await expect(suggestions.getByText('Tiny Harbour')).toHaveCount(0);
});

test('a returned piece leaves My Inventory completely', async ({ page, baseURL }) => {
  await open(page, baseURL!, {
    holdings: [
      holdingDto('h1', 'kept', { artwork: artworkDto('kept', { title: 'Still Here' }) }),
      holdingDto('h2', 'gone', { artwork: artworkDto('gone', { title: 'Sent Back' }), status: 'returned', returnedAt: AS_OF }),
    ],
  });
  await page.goto('/aggregator/collection');

  await expect(page.getByText('Still Here').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Sent Back')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Returned/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^All 1$/ })).toBeVisible();
});

test('asking to keep a piece longer takes an assurance and shows GalleryZone’s answer', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, { inventory: [] });
  const base = holdingDto('h1', 'a1');
  let asked: { assurance: string } | null = null;
  const pending = () => ({
    ...base,
    extensionRequest: { status: 'pending', assurance: asked!.assurance, requestedAt: AS_OF, decidedAt: null, note: null, previousExpiresAt: base.expiresAt },
  });
  await page.route('**/v1/aggregator/holdings/h1', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(asked ? pending() : base) }));
  await page.route('**/v1/aggregator/holdings/h1/extension', (route) => {
    asked = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(pending()) });
  });
  await page.goto('/aggregator/collection/h1');

  await page.getByRole('button', { name: 'Ask to keep it longer' }).click();
  const send = page.getByRole('button', { name: 'Send request' });
  await expect(send).toBeDisabled();
  await page.getByLabel('Your assurance that it will sell').fill('Too short');
  await expect(send).toBeDisabled();
  await page.getByLabel('Your assurance that it will sell').fill('A collector has viewed it twice and confirms this week.');
  await send.click();

  await expect(page.getByText('Waiting for GalleryZone')).toBeVisible();
  await expect(page.getByText(/A collector has viewed it twice/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask to keep it longer' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('extension-pending.png'), fullPage: true });
  expect(asked).toEqual({ assurance: 'A collector has viewed it twice and confirms this week.' });
});

test('a declined request stands for the window, and the piece cannot be asked about again', async ({ page, baseURL }) => {
  await open(page, baseURL!);
  const base = holdingDto('h1', 'a1');
  await json(page, '**/v1/aggregator/holdings/h1', {
    ...base,
    extensionRequest: { status: 'declined', assurance: 'It will sell.', requestedAt: AS_OF, decidedAt: AS_OF, note: 'Not this month.', previousExpiresAt: base.expiresAt },
  });
  await page.goto('/aggregator/collection/h1');

  await expect(page.getByText('GalleryZone said no')).toBeVisible();
  await expect(page.getByText(/Not this month\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask to keep it longer' })).toHaveCount(0);
});

// ---- Reservation payment through Razorpay: an intent is opened, paid, then verified -----------

/** What POST /v1/aggregator/reservation-intents answers when Razorpay is live. */
const razorpayIntent = (intentId: string, orderId: string, amountPaise: number) => ({
  mode: 'razorpay',
  intentId,
  keyId: 'rzp_test_fake',
  razorpayOrderId: orderId,
  amountPaise,
  currency: 'INR',
  name: 'GalleryZone',
  description: 'Reserve artwork (advance + delivery)',
});

/** The signed success payload Checkout.js hands back. The API verifies its HMAC AND re-reads the order. */
const SUCCESS = {
  razorpay_order_id: 'order_test_1',
  razorpay_payment_id: 'pay_test_1',
  razorpay_signature: 'deadbeef',
};

/** Stands in for Razorpay Checkout.js: records what it was opened with, then completes or is dismissed. */
async function fakeRazorpay(page: Page, behaviour: 'pay' | 'close') {
  await page.addInitScript(([mode, success]) => {
    type Options = {
      key: string;
      order_id: string;
      amount: number;
      handler: (r: unknown) => void;
      modal: { ondismiss: () => void };
    };
    (window as unknown as { Razorpay: unknown }).Razorpay = class {
      private readonly options: Options;
      constructor(options: Options) {
        this.options = options;
        (window as unknown as { __rzp: Options }).__rzp = options;
      }
      on() {
        /* payment.failed is not exercised here */
      }
      open() {
        setTimeout(
          () =>
            mode === 'pay'
              ? this.options.handler(success)
              : this.options.modal.ondismiss(),
          50,
        );
      }
    };
  }, [behaviour, SUCCESS] as const);
}

test('reservation opens Razorpay, and verifying the payment creates the holding', async ({ page, baseURL }) => {
  await open(page, baseURL!, { inventory: [listed('a1', monthOne)] });
  await fakeRazorpay(page, 'pay');
  const created: unknown[] = [];
  const verified: unknown[] = [];

  await page.route('**/v1/aggregator/reservation-intents', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    created.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(razorpayIntent('ri1', 'order_test_1', 900_000)),
    });
  });
  await page.route('**/v1/aggregator/reservation-intents/ri1/verify', (route) => {
    verified.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ status: 'finalized', holdingId: 'h1' }),
    });
  });
  await json(page, '**/v1/aggregator/holdings/h1', holdingDto('h1', 'a1'));

  await page.goto('/aggregator/inventory/a1/reserve');
  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();
  await page.waitForURL('**/aggregator/collection/h1');

  expect(created).toEqual([{ artworkId: 'a1', sellingPricePaise: 13_000_000, idempotencyKey: expect.any(String) }]);
  // The server re-reads the order itself; the page only hands over what Checkout.js returned.
  expect(verified).toEqual([
    {
      razorpayOrderId: SUCCESS.razorpay_order_id,
      razorpayPaymentId: SUCCESS.razorpay_payment_id,
      razorpaySignature: SUCCESS.razorpay_signature,
    },
  ]);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as {
          __rzp: { key: string; order_id: string; amount: number };
        }).__rzp,
    ),
  ).toMatchObject({
    key: 'rzp_test_fake',
    order_id: 'order_test_1',
    amount: 900_000,
  });
});

test('closing Razorpay reserves nothing and sends no verify request', async ({ page, baseURL }) => {
  await open(page, baseURL!, { inventory: [listed('a1', monthOne)] });
  await fakeRazorpay(page, 'close');
  const verified: unknown[] = [];

  await json(page, '**/v1/aggregator/reservation-intents', razorpayIntent('ri2', 'order_test_2', 900_000), 'POST');
  await page.route('**/v1/aggregator/reservation-intents/ri2/verify', (route) => {
    verified.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ status: 'cancelled' }),
    });
  });

  await page.goto('/aggregator/inventory/a1/reserve');
  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();

  await expect(page.getByText('Payment was cancelled')).toBeVisible();
  // Nothing to verify without a signed payment; the server's webhook covers a late UPI capture.
  expect(verified).toEqual([]);
  await expect(page).toHaveURL(/\/aggregator\/inventory\/a1\/reserve$/);
});

test('simulated mode finalizes the intent without opening Razorpay', async ({ page, baseURL }) => {
  await open(page, baseURL!, { inventory: [listed('a1', monthOne)] });
  const verified: unknown[] = [];

  await json(page, '**/v1/aggregator/reservation-intents', { mode: 'simulated', intentId: 'ri3', amountPaise: 900_000 }, 'POST');
  await page.route('**/v1/aggregator/reservation-intents/ri3/verify', (route) => {
    verified.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ status: 'finalized', holdingId: 'h3' }),
    });
  });
  await json(page, '**/v1/aggregator/holdings/h3', holdingDto('h3', 'a1'));

  await page.goto('/aggregator/inventory/a1/reserve');
  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();
  await page.waitForURL('**/aggregator/collection/h3');

  expect(verified).toEqual([{}]);
});

test('earnings are read-only and expose no top-up or withdrawal controls', async ({ page, baseURL }) => {
  await open(page, baseURL!);
  await json(page, '**/v1/aggregator/wallet/transactions', {
    transactions: [
      {
        id: 'e1',
        amountPaise: 2_500_000,
        reason: 'commission',
        holdingId: null,
        at: '2026-09-29T10:00:00.000Z',
      },
    ],
  });

  await page.goto('/aggregator/earnings');

  await expect(page.getByText('Owed to you', { exact: true })).toBeVisible();
  await expect(page.getByText('How the money moves')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to wallet' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /withdraw/i })).toHaveCount(0);
  await expect(page.getByText(/Commission/).last()).toBeVisible();
});

test('a paid reservation that loses the allocation race says the payment is being refunded', async ({ page, baseURL }) => {
  await open(page, baseURL!, { inventory: [listed('a1', monthOne)] });
  await fakeRazorpay(page, 'pay');
  await json(page, '**/v1/aggregator/reservation-intents', razorpayIntent('ri4', 'order_test_4', 900_000), 'POST');
  // Payment captured, but another aggregator got the piece first: the server queues the refund.
  await json(page, '**/v1/aggregator/reservation-intents/ri4/verify', { status: 'needs_refund' }, 'POST');

  await page.goto('/aggregator/inventory/a1/reserve');
  await page.getByRole('button', { name: /Pay .* & reserve/ }).click();

  await expect(page.getByText(/Your payment is being refunded/)).toBeVisible();
  await expect(page).toHaveURL(/\/reserve$/);
});

// ---- Cash sales: the full price is due at GalleryZone within 2 days ----------------------------

const cashSale = (id: string, soldDaysAgo: number, over: Record<string, unknown> = {}) => ({
  id, holdingId: `h-${id}`, artworkId: 'a1', soldPricePaise: 15_750_000, buyerName: `Buyer ${id}`, buyerEmail: 'b@example.in', buyerPhone: '9000000000',
  deliveryAddress: '1 Road, Hyderabad, Telangana, 500034', deliveryMode: 'courier', paymentRoute: 'cash_at_premises', remittedAt: null,
  remitDueAt: new Date(Date.now() + (2 - soldDaysAgo) * DAY).toISOString(), remittedVia: null, shipmentStatus: 'preparing', dispatchedAt: null, deliveredAt: null,
  courierRef: null, soldAt: new Date(Date.now() - soldDaysAgo * DAY).toISOString(), ...over,
});

async function openSettlements(page: Page, baseURL: string) {
  await open(page, baseURL);
  const sales = [cashSale('s1', 1), cashSale('s2', 4)];
  const remaining = [...sales];
  await page.route('**/v1/aggregator/sales', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(sales) }));
  await page.route('**/v1/aggregator/sales/remittances-due', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(remaining) }));
  return { sales, remaining };
}

test('a cash sale shows when it is due, and an overdue one says so', async ({ page, baseURL }) => {
  await openSettlements(page, baseURL!);
  await page.goto('/aggregator/settlements');

  await expect(page.getByRole('heading', { name: 'Owed to GalleryZone' })).toBeVisible();
  await expect(page.getByText(/Pay in the full amount within 2 days through Razorpay/)).toBeVisible();
  const due = new Date(Date.now() + 1 * DAY).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  await expect(page.locator('li').filter({ hasText: 'Buyer s1' })).toContainText(`due ${due}`);
  await expect(page.locator('li').filter({ hasText: 'Buyer s2' })).toContainText('Overdue by 2 days');
});

test('every due sale is paid in a single Razorpay checkout by default', async ({ page, baseURL }) => {
  const { remaining } = await openSettlements(page, baseURL!);
  let startBody: unknown = null;
  await page.route('**/v1/aggregator/sales/remittance-payments', (route) => {
    startBody = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ mode: 'simulated', remittanceId: 'rm1', amountPaise: 31_500_000 }) });
  });
  await page.route('**/v1/aggregator/sales/remittance-payments/rm1/simulate', (route) => {
    remaining.length = 0;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ status: 'paid', amountPaise: 31_500_000 }) });
  });
  await page.goto('/aggregator/settlements');

  await page.getByRole('button', { name: /Pay .* through Razorpay/ }).click();
  await expect(page.getByText(/Remitted 2 sales/)).toBeVisible();
  expect(startBody).toEqual({ saleIds: ['s1', 's2'] });
});

test('ticking specific sales pays only those through Razorpay', async ({ page, baseURL }) => {
  const { remaining } = await openSettlements(page, baseURL!);
  let startBody: unknown = null;
  await page.route('**/v1/aggregator/sales/remittance-payments', (route) => {
    startBody = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ mode: 'simulated', remittanceId: 'rm2', amountPaise: 15_750_000 }) });
  });
  await page.route('**/v1/aggregator/sales/remittance-payments/rm2/simulate', (route) => {
    const at = remaining.findIndex((s) => s.id === 's1');
    if (at >= 0) remaining.splice(at, 1);
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ status: 'paid', amountPaise: 15_750_000 }) });
  });
  await page.goto('/aggregator/settlements');

  await page.locator('li').filter({ hasText: 'Buyer s1' }).getByRole('checkbox').check();
  await page.getByRole('button', { name: /Pay .* through Razorpay/ }).click();
  await expect(page.getByText(/Remittance paid/)).toBeVisible();
  expect(startBody).toEqual({ saleIds: ['s1'] });
});

test('Browse GalleryZone: search, the category chips, the Filters panel and Sort narrow the grid', async ({ page, baseURL }) => {
  await open(page, baseURL!, {
    inventory: [
      listed('a1', monthOne, { title: 'Monsoon Window', artistName: 'Asha Rao', medium: 'oil-on-canvas', category: 'painting' }),
      listed('a2', monthTwo, { title: 'Lotus Pond', artistName: 'Ravi Menon', medium: 'watercolor', category: 'painting', sizeBand: 'small' }),
      listed('a3', monthOne, { title: 'Quiet Field', artistName: 'Asha Rao', medium: 'charcoal', category: 'drawing' }),
    ],
  });
  await page.goto('/aggregator/inventory');
  await expect(page.getByText('3 artworks available')).toBeVisible();
  const cards = page.locator('a[href^="/marketplace/"]');

  // Search: by artist, then by something that is not there.
  const search = page.getByRole('searchbox', { name: /Search artworks/ });
  await search.fill('asha');
  await expect(page.getByText('2 of 3 artworks')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Lotus Pond' })).toHaveCount(0);
  await search.fill('nothing like this');
  await expect(page.getByText('No artworks match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await expect(page.getByText('3 artworks available')).toBeVisible();

  // Category chips come from what is on the shelf.
  await page.getByRole('button', { name: 'Drawing', exact: true }).click();
  await expect(page.getByText('1 of 3 artworks')).toBeVisible();
  await expect(cards.first()).toHaveAttribute('href', '/marketplace/a3');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByText('3 artworks available')).toBeVisible();

  // The Filters panel: pick a medium, see the count on the button, reset.
  await page.getByRole('button', { name: /Filters/ }).click();
  const panel = page.getByRole('dialog');
  await panel.getByText('Watercolor').click();
  await panel.getByRole('button', { name: 'Show 1 artwork' }).click();
  await expect(page.getByText('1 of 3 artworks')).toBeVisible();
  await expect(cards.first()).toHaveAttribute('href', '/marketplace/a2');
  await expect(page.getByRole('button', { name: /Filters/ })).toContainText('1');
  await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Show 3 artworks$/ }).click();
  await expect(page.getByText('3 artworks available')).toBeVisible();

  // Sort: month 2's price is lower, so it leads low to high.
  await page.getByRole('combobox', { name: 'Sort artworks' }).click();
  await page.getByRole('option', { name: 'Price: Low to High' }).click();
  await expect(cards.first()).toHaveAttribute('href', '/marketplace/a2');
});

test('the old wallet addresses redirect to Earnings, so old bookmarks and emails keep working', async ({ request, baseURL }) => {
  for (const [from, to] of [['/dashboard/wallet', '/dashboard/earnings'], ['/aggregator/wallet', '/aggregator/earnings']]) {
    const res = await request.get(`${baseURL}${from}`, { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers()['location']).toMatch(new RegExp(`${to}$`));
  }
});

test('the dashboard: before the first reservation, Recent activity shows the newest pieces to reserve, not an empty card', async ({ page, baseURL }) => {
  await open(page, baseURL!, {
    inventory: [listed('a1', monthOne, { title: 'Monsoon Study' }), listed('a2', monthTwo, { title: 'Tiny Harbour' })],
    holdings: [],
  });
  await page.goto('/aggregator/dashboard');
  await expect(page.getByText('No activity yet. These are the newest pieces you can reserve.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Monsoon Study/ })).toHaveAttribute('href', '/aggregator/inventory/a1/reserve');
  await expect(page.getByRole('link', { name: /Tiny Harbour/ })).toHaveAttribute('href', '/aggregator/inventory/a2/reserve');
  await expect(page.getByRole('button', { name: 'Browse Inventory' })).toBeVisible();
});

test('the Browse heart saves a piece to the wishlist, and the Saved chip shows only saved pieces', async ({ page, baseURL }) => {
  await open(page, baseURL!, {
    inventory: [listed('a1', monthOne, { title: 'Monsoon Window' }), listed('a2', monthTwo, { title: 'Lotus Pond' })],
  });
  const saved: string[] = [];
  await page.route('**/v1/me/wishlist', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ entries: saved.map((artworkId) => ({ artworkId, addedAt: '2026-11-14T00:00:00.000Z' })) }) }),
  );
  await page.route('**/v1/me/wishlist/items', (route) => {
    saved.push((route.request().postDataJSON() as { artworkId: string }).artworkId);
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await page.goto('/aggregator/inventory');
  await expect(page.getByText('2 artworks available')).toBeVisible();

  // Nothing saved yet: the Saved chip says so instead of showing a blank page.
  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(page.getByText('Nothing saved yet')).toBeVisible();
  await page.getByRole('button', { name: /^Saved/ }).click();

  // The heart saves without opening the piece.
  await page.getByRole('button', { name: 'Save for later' }).first().click();
  await expect.poll(() => saved).toEqual(['a1']);
  await expect(page).toHaveURL(/\/aggregator\/inventory$/);
  await expect(page.getByRole('button', { name: 'Remove from saved' })).toHaveCount(1);

  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(page.getByText('1 of 2 artworks')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Lotus Pond' })).toHaveCount(0);
});
