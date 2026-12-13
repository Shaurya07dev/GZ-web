// 24 h cache for the "delivery from ₹X" quote on the aggregator inventory (BH-18).
// One Firestore doc per (pickup pincode, drop pincode, weight band), so it
// survives restarts and is shared between instances.
//
// The inventory browse and the reservation intent both read it, so the charge
// matches the quote the aggregator was shown.

import type { Db } from "@galleryzone/db";
import { getShippingRate, type ShippingRateInput } from "./shiprocket.ts";

export const SHIPPING_QUOTE_CACHE = "shippingQuoteCache";
export const SHIPPING_QUOTE_TTL_MS = 24 * 60 * 60 * 1000;

/** ShipRocket prices in 0.5 kg steps: 0.2 → 0.5, 0.5 → 0.5, 0.51 → 1. */
export function weightBandKg(weightKg: number): number {
  return Math.max(1, Math.ceil(weightKg / 0.5)) * 0.5;
}

/** Doc id. Pincodes are typed by users, so "/" must not reach the path. */
export function shippingQuoteCacheKey(pickupPincode: string, dropPincode: string, weightKg: number): string {
  return `${encodeURIComponent(pickupPincode)}_${encodeURIComponent(dropPincode)}_${weightBandKg(weightKg)}`;
}

// A page's chunk often holds several pieces by one artist; they share one request.
const inflight = new Map<string, Promise<number | null>>();

/**
 * Rate in paise, or null when ShipRocket gives none. Nulls are not cached:
 * getShippingRate returns null for an outage as well as an unserviceable route.
 * The declared value is not part of the key: a hit reuses the rate quoted for
 * whichever piece filled it.
 */
export function cachedShippingRatePaise(db: Db, input: ShippingRateInput, getRate = getShippingRate): Promise<number | null> {
  const key = shippingQuoteCacheKey(input.pickupPincode, input.dropPincode, input.weightKg);
  let pending = inflight.get(key);
  if (!pending) {
    pending = readThrough(db, key, input, getRate).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}

async function readThrough(db: Db, key: string, input: ShippingRateInput, getRate: typeof getShippingRate): Promise<number | null> {
  const ref = db.collection(SHIPPING_QUOTE_CACHE).doc(key);
  // A cache that can't be read or written must not cost the live quote.
  const hit = (await ref.get().catch(() => null))?.data() as { ratePaise: number; expiresAt: FirebaseFirestore.Timestamp } | undefined;
  if (hit && hit.expiresAt.toMillis() > Date.now()) return hit.ratePaise;

  const quote = await getRate({ ...input, weightKg: weightBandKg(input.weightKg) });
  if (!quote) return null;
  await ref
    .set({ ratePaise: quote.ratePaise, expiresAt: new Date(Date.now() + SHIPPING_QUOTE_TTL_MS) })
    .catch((error) => console.error(JSON.stringify({ event: "shipping.quote_cache.write_failed", key, error: String(error) })));
  return quote.ratePaise;
}
