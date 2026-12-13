import { test, expect, type Page } from '@playwright/test';
import { signInAs } from '../support/auth';
import { dismissCookieConsent } from '../support/settle';

// The artist's side of a sale (BH-12): Confirm, then Ready to ship, which uploads the parcel
// photos and books the courier, and what the table says afterwards. The API and the bucket are
// stubbed, so this covers the screens and the requests they make.

const CORS = { 'access-control-allow-origin': '*' };

async function json(page: Page, pattern: string, body: unknown, status = 200) {
  await page.route(pattern, (route) => route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) }));
}

const order = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, artworkId: `art-${id}`, customerId: 'buyer', addressId: 'addr', displayPricePaise: 2_500_000, gstPaise: 0,
  deliveryChargePaise: 0, convenienceFeePaise: 0, totalPaise: 2_500_000, status, rateConfigVersionId: 'v1',
  createdAt: '2026-12-10T10:00:00.000Z', artistNetPaise: 2_000_000,
  artwork: { title: `Piece ${id}`, artistName: 'Meera Kulkarni', artistId: 'artist1', thumbnailUrl: null, productCode: `GZ-${id}` },
  ...over,
});

async function openOrders(page: Page, baseURL: string, orders: unknown[]) {
  // Anything not stubbed below fails fast instead of reaching a real API.
  await page.route('**/v1/**', (route) => route.abort());
  await dismissCookieConsent(page);
  await signInAs(page.context(), 'artist', baseURL);
  await json(page, '**/v1/auth/me', { uid: 'artist1', role: 'artist', status: 'active', name: 'Meera Kulkarni', email: 'meera@example.in', phone: null, roleGrants: [] });
  await json(page, '**/v1/artist/orders', { orders });
  await json(page, '**/v1/artist/artworks', { artworks: [] });
  await page.goto('/dashboard/orders');
}

const row = (page: Page, id: string) => page.locator('tbody tr').filter({ hasText: `Piece ${id}` });

test('a paid order is confirmed; booked, waiting and failed ones say where they stand', async ({ page, baseURL }) => {
  await openOrders(page, baseURL!, [
    order('paid', 'paid'),
    order('booked', 'packed', {
      shiprocketStage: 'pickup', shiprocketTrackingId: 'AWB5001', shiprocketCarrier: 'Delhivery',
      pickupScheduledDate: '2026-12-15 12:00:00', estimatedDeliveryDate: '2026-12-19', shiprocketLabelUrl: 'https://labels.example.invalid/5001.pdf',
    }),
    order('waiting', 'packed', { courierPending: true }),
    order('failed', 'packed', { courierPending: true, bookingFailed: true }),
  ]);

  await expect(row(page, 'booked')).toContainText('AWB AWB5001');
  await expect(row(page, 'booked')).toContainText('Pickup 15 Dec 2026');
  await expect(row(page, 'booked')).toContainText('Expected 19 Dec 2026');
  await expect(row(page, 'booked').getByRole('link', { name: 'Print label' })).toHaveAttribute('href', 'https://labels.example.invalid/5001.pdf');
  await expect(row(page, 'waiting')).toContainText('Courier not assigned yet');
  await expect(row(page, 'failed')).toContainText('Booking failed: GalleryZone is on it');

  await json(page, '**/v1/artist/orders/paid/confirm', { orderId: 'paid', status: 'confirmed' });
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/v1/artist/orders/paid/confirm'));
  await row(page, 'paid').getByRole('button', { name: 'Confirm' }).click();
  await sent;
});

test('Ready to ship uploads the photos, sends the parcel and shows a refusal as the API words it', async ({ page, baseURL }) => {
  await openOrders(page, baseURL!, [order('confirmed', 'confirmed')]);
  const photoUrl = 'https://api.example.invalid/v1/images/packing/confirmed/abc.jpg';
  await json(page, '**/v1/artist/orders/confirmed/packing-photos/upload-url', {
    uploadUrl: 'https://bucket.example.invalid/packing/abc.jpg', url: photoUrl, headers: { 'Content-Type': 'image/jpeg' },
  });
  await page.route('https://bucket.example.invalid/**', (route) => route.fulfill({ status: 200, headers: CORS }));
  const refusal = 'Add your pickup address in My Profile first';
  await json(page, '**/v1/artist/orders/confirmed/ready-to-ship', { type: 'about:blank', title: refusal, status: 400, code: 'pickup_address_required' }, 400);

  await row(page, 'confirmed').getByRole('button', { name: 'Ready to ship' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Weight (kg)').fill('4.2');
  await dialog.getByLabel('Length (cm)').fill('90');
  await dialog.getByLabel('Breadth (cm)').fill('70');
  await dialog.getByLabel('Height (cm)').fill('12');
  await dialog.getByLabel(/Photos of the packed parcel/).setInputFiles({ name: 'parcel.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('photo') });

  const sent = page.waitForRequest('**/v1/artist/orders/confirmed/ready-to-ship');
  await dialog.getByRole('button', { name: 'Book the courier' }).click();
  expect((await sent).postDataJSON()).toEqual({ weightKg: 4.2, lengthCm: 90, breadthCm: 70, heightCm: 12, photoUrls: [photoUrl] });
  await expect(dialog.getByRole('alert')).toHaveText(refusal);
});
