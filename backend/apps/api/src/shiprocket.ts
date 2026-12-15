// ShipRocket is the courier aggregator GalleryZone uses for every leg of a
// piece's journey — artist to aggregator (inbound to a gallery) and
// aggregator / warehouse to buyer (outbound after a sale). The client (18 Oct
// 2026) wants the four live stages visible to all three roles: PICKUP ->
// IN_TRANSIT -> OUT_FOR_DELIVERY -> DELIVERED, with the AWB tracking number
// and courier name.
//
// This file is a thin wrapper. ShipRocket has two surfaces we touch:
//   1. REST API (POST /auth/login, POST /orders/create/adhoc, GET /tracking/)
//      — called to book a shipment and to pull a status snapshot when a
//      webhook was missed.
//   2. Webhook — ShipRocket POSTs to us on every status change; the signature
//      header is a SHA256 HMAC of the raw body using our webhook secret.
//
// When the env vars aren't set, booking fails explicitly. The reservation is
// still valid and its caller logs the operations error, but no synthetic AWB
// is written and no user is told a courier pickup exists when it does not.

import { createHmac, timingSafeEqual } from "node:crypto";

export interface ShiprocketConfig {
  baseUrl: string;
  email: string;
  password: string;
  webhookSecret: string;
  pickupLocationName: string;
}

/**
 * All-or-nothing configuration: booking without the webhook token creates a
 * shipment that can never advance in GalleryZone, which is not a usable live
 * integration. Empty means deliberately disabled; a partial setup fails boot.
 */
export function shiprocketConfigFrom(source: NodeJS.ProcessEnv): ShiprocketConfig | null {
  const email = source.SHIPROCKET_EMAIL?.trim() ?? "";
  const password = source.SHIPROCKET_PASSWORD?.trim() ?? "";
  const webhookSecret = source.SHIPROCKET_WEBHOOK_SECRET?.trim() ?? "";
  const supplied = [email, password, webhookSecret].filter(Boolean).length;
  if (supplied === 0) return null;
  if (supplied !== 3) {
    throw new Error(
      "Incomplete ShipRocket configuration: SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD and " +
        "SHIPROCKET_WEBHOOK_SECRET must be set together.",
    );
  }
  return {
    baseUrl: (source.SHIPROCKET_BASE_URL?.trim() || "https://apiv2.shiprocket.in/v1/external").replace(/\/$/, ""),
    email,
    password,
    webhookSecret,
    pickupLocationName: source.SHIPROCKET_PICKUP_LOCATION_NAME?.trim() || "Primary",
  };
}

const CONFIG = shiprocketConfigFrom(process.env);

export type ShiprocketStage = "pickup" | "in_transit" | "out_for_delivery" | "delivered";

export interface BookedShipment {
  trackingId: string;
  carrier: string | null;
  stage: ShiprocketStage;
  real: true;
  /** The courier's AWB, or null when none was assigned (trackingId then holds the shipment id). */
  awb: string | null;
  /** ShipRocket's own ids. Cancelling takes their order id, not ours. */
  shiprocketOrderId: number;
  shiprocketShipmentId: number;
  /** When the courier is due, as ShipRocket sends it; null if it gave none. */
  pickupScheduledDate: string | null;
  /** False when ShipRocket has the order but no courier is coming for it. */
  courierRequested: boolean;
  /** Why the courier step failed, when it threw. */
  failure: string | null;
}

export interface ShipmentBookingInput {
  // The internal id ShipRocket echoes back on webhooks — holding-{id} for an
  // artist->aggregator leg, sale-{id} for an aggregator->buyer leg.
  orderReference: string;
  pickup: ShipmentParty;
  dropoff: ShipmentParty;
  weightKg: number;
  artworkTitle: string;
  valueInr: number;
  /**
   * Public URL Shiprocket fetches to print the GST tax invoice onto the
   * parcel. Only set when the leg actually carries a tax invoice (marketplace
   * outbound = yes; artist→aggregator inbound = no, there's no sale yet).
   * HMAC-token-protected so a stranger can't enumerate invoices via the URL.
   */
  invoiceUrl?: string;
  /**
   * The 12-digit NIC e-way bill number generated for this consignment
   * (if value ≥ ₹50,000 and the EwayBillService was reachable). When
   * set, Shiprocket prints it on the shipping label — the courier
   * driver may be asked to show it at a checkpoint, and the e-way
   * bill is also attached to the physical challan in the parcel.
   */
  ewayBillNo?: string;
  /**
   * Shiprocket pickup-location nickname for this specific pickup. When
   * provided, Shiprocket uses the registered warehouse matching that
   * nickname as the pickup address. When omitted, falls back to the
   * account-level default (SHIPROCKET_PICKUP_LOCATION_NAME = GalleryZone
   * HQ), which is almost never what we want — see the comment on
   * registerPickupLocation for the full history.
   */
  pickupLocationNickname?: string;
  /**
   * The courier company id from the serviceability quote that fed the
   * buyer's displayed delivery charge. When passed, we force Shiprocket
   * to assign THIS courier on the courier/assign/awb step so the billed
   * rate matches what the buyer saw within Shiprocket's own slot-level
   * variance (±₹5 typically). When omitted, Shiprocket picks the
   * cheapest serviceable courier at book time — which can drift
   * materially from the quote if a courier dropped out of serviceability
   * in between.
   */
  preferredCourierId?: number;
  /** The packed parcel. Left out on the legs where nobody measures it. */
  lengthCm?: number;
  breadthCm?: number;
  heightCm?: number;
  /**
   * What the BUYER paid for freight on the invoice (OrderDoc.deliveryChargePaise
   * / 100, rounded). Shiprocket prints this on the AWB label under
   * "Shipping Charges" so a dispute or RTO can itemise what the buyer
   * paid vs the artwork. Not the courier's own fee to GalleryZone.
   * Omit on legs where no buyer paid freight (e.g. internal
   * artist→aggregator rotation). Default 0 means "₹0 on the label".
   */
  shippingChargesInr?: number;
  /** A shipment ShipRocket already has: finish booking it instead of creating another. */
  progress?: ShipmentProgress;
  /** Called once ShipRocket has the order, and again with the AWB, so a later failure can resume. */
  onProgress?: (progress: ShipmentProgress) => Promise<void>;
}

export interface ShipmentProgress {
  shiprocketOrderId: number;
  shiprocketShipmentId: number;
  awb: string | null;
  carrier: string | null;
}

export interface ShipmentParty {
  name: string;
  phone: string;
  line1: string;
  // Explicit `| undefined` is required under exactOptionalPropertyTypes to
  // accept call sites that may pass undefined (via `profile?.pickupLine2`).
  line2?: string | null | undefined;
  city: string;
  state: string;
  pincode: string;
}

interface AuthCache {
  token: string;
  expiresAt: number;
}

let authCache: AuthCache | null = null;
// Parallel quotes on a cold cache would each log in; they share one attempt.
let pendingToken: Promise<string> | null = null;

// A hung ShipRocket call must not hold a checkout or a booking open. Booking
// calls get longer: giving up on one they are still working on costs a retry.
const RATE_TIMEOUT_MS = 10_000;
const BOOKING_TIMEOUT_MS = 20_000;

export function isShiprocketConfigured(): boolean {
  return CONFIG !== null;
}

/**
 * Registers a new pickup location on the Shiprocket account so a specific
 * artist's address becomes a valid `pickup_location` nickname. Called once
 * per artist when they complete KYC, or lazily on first sale.
 *
 * CRITICAL (client bug 16 Nov 2026): without this, every order books
 * against the single account-level pickup nickname (SHIPROCKET_PICKUP_
 * LOCATION_NAME), which means the courier shows up at GalleryZone HQ
 * instead of the artist's studio. The per-order pickup_customer_name /
 * _phone / _address fields we send in bookShipment are IGNORED by
 * Shiprocket when pickup_location is set — their validator only honours
 * the account-registered warehouse that matches the nickname.
 *
 * So each artist needs their own warehouse on the account. We generate
 * a stable, unique nickname like "artist-{first 8 chars of uid}" so the
 * same artist always maps to the same warehouse (idempotent) and we can
 * spot-check in Shiprocket's dashboard.
 *
 * Returns the nickname (caller should persist it on the artist profile).
 * Throws if Shiprocket rejects — usually a duplicate nickname (already
 * registered, safe to use as-is) or a bad pincode / missing phone.
 */
export interface PickupLocationInput {
  nickname: string;
  name: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
}

export async function registerPickupLocation(input: PickupLocationInput): Promise<{ nickname: string; alreadyExisted: boolean }> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured");
  const token = await getToken();
  const res = await fetch(`${CONFIG!.baseUrl}/settings/company/addpickup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      pickup_location: input.nickname,
      name: input.name,
      email: input.email,
      phone: input.phone,
      address: input.addressLine1,
      address_2: input.addressLine2 ?? "",
      city: input.city,
      state: input.state,
      country: "India",
      pin_code: input.pincode,
    }),
    signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
  });
  if (res.ok) {
    return { nickname: input.nickname, alreadyExisted: false };
  }
  const bodyText = await res.text().catch(() => "");
  // Shiprocket's duplicate-nickname error has a few shapes depending on
  // which deployment is live. Any 4xx mentioning "exists" / "already" /
  // "duplicate" means the warehouse is on file and the nickname is
  // reusable — not an error we should propagate.
  const existsLike = /already|exists|duplicate/i.test(bodyText);
  if (existsLike) return { nickname: input.nickname, alreadyExisted: true };
  throw new Error(
    `ShipRocket addpickup failed (${res.status}): ${bodyText.slice(0, 500)}`,
  );
}

/**
 * Build a stable per-vendor pickup nickname. Short enough to pass
 * Shiprocket's length rules (max ~36 chars observed); stable so the
 * same user always maps to the same warehouse on repeat registrations.
 * Role prefix distinguishes artist warehouses from aggregator warehouses
 * in the Shiprocket dashboard (which otherwise is an unstructured list).
 */
export function pickupNicknameFor(role: "artist" | "aggregator", userId: string): string {
  return `${role}-${userId.slice(0, 20)}`;
}

/** @deprecated use pickupNicknameFor(...) — kept for any legacy callers. */
export function artistPickupNickname(artistId: string): string {
  return pickupNicknameFor("artist", artistId);
}

/** Load/save the auth token in Firestore so Railway restarts don't
 *  cost a /auth/login round-trip on the first booking after wake.
 *  Audit 11.2. Doc id includes the email so credential rotation
 *  invalidates the cache cleanly. */
async function loadPersistedToken(): Promise<AuthCache | null> {
  try {
    const { getApps } = await import("firebase-admin/app");
    const { getFirestore } = await import("firebase-admin/firestore");
    const { Collections } = await import("@galleryzone/db");
    const app = getApps()[0];
    if (!app) return null;
    const db = getFirestore(app);
    const docId = `${CONFIG!.email.toLowerCase()}`;
    const snap = await db.collection(Collections.shiprocketSessions).doc(docId).get();
    const data = snap.data() as { token?: string; expiresAt?: FirebaseFirestore.Timestamp } | undefined;
    if (!data?.token || !data?.expiresAt) return null;
    return { token: data.token, expiresAt: data.expiresAt.toMillis() };
  } catch {
    return null;
  }
}

async function persistToken(cache: AuthCache): Promise<void> {
  try {
    const { getApps } = await import("firebase-admin/app");
    const { getFirestore, Timestamp } = await import("firebase-admin/firestore");
    const { Collections } = await import("@galleryzone/db");
    const app = getApps()[0];
    if (!app) return;
    const db = getFirestore(app);
    const docId = `${CONFIG!.email.toLowerCase()}`;
    await db.collection(Collections.shiprocketSessions).doc(docId).set({
      token: cache.token,
      expiresAt: Timestamp.fromMillis(cache.expiresAt),
    });
  } catch {
    // Persistence is a cache optimization — never fail a booking if
    // Firestore is temporarily unavailable; the in-memory cache still
    // works for this process.
  }
}

function getToken(): Promise<string> {
  pendingToken ??= readOrFetchToken().finally(() => {
    pendingToken = null;
  });
  return pendingToken;
}

async function readOrFetchToken(): Promise<string> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket credentials are not configured");
  // Tokens are valid for 10 days; refresh a day early to leave a cushion.
  if (authCache && authCache.expiresAt > Date.now() + 86_400_000) return authCache.token;
  // Post-restart: try the Firestore cache before hitting /auth/login.
  if (!authCache) {
    const persisted = await loadPersistedToken();
    if (persisted && persisted.expiresAt > Date.now() + 86_400_000) {
      authCache = persisted;
      return persisted.token;
    }
  }
  const res = await fetch(`${CONFIG!.baseUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: CONFIG!.email, password: CONFIG!.password }),
    signal: AbortSignal.timeout(RATE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ShipRocket auth failed (${res.status})`);
  const data = (await res.json()) as { token: string };
  authCache = { token: data.token, expiresAt: Date.now() + 9 * 86_400_000 };
  await persistToken(authCache);
  return data.token;
}

// --- Rate quote (serviceability) --------------------------------------------
// Audit #3: the backend used to charge a flat `rates.deliveryChargePaise`
// (prod: 2500 paise = ₹25) for every order regardless of actual courier
// cost. This endpoint asks ShipRocket what the cheapest serviceable courier
// is for a specific pickup→drop + weight + value, and returns a quote in
// paise so checkout can use it.

export interface ShippingRateInput {
  pickupPincode: string;
  dropPincode: string;
  weightKg: number;
  /** Declared value in rupees — insurance / COD limits depend on this. */
  valueInr: number;
  codEnabled?: boolean;
}

/**
 * Cap on declared_value sent to Shiprocket. Courier insurance premiums
 * are roughly 0.5-2% of declared_value, and most couriers cap coverage
 * at Rs 25,000 anyway -- declaring a Rs 50,505 artwork adds ~Rs 500-1000
 * to the quote in insurance premium while buying coverage you can't
 * actually claim. 14 Dec 2026: a ~2kg piece quoted Rs 1000+ purely due
 * to its Rs 50,505 declared value; the artwork is uninsured in transit
 * either way, we carry the risk ourselves.
 *
 * SHIPROCKET_DECLARED_VALUE_CAP_INR env overrides. Default Rs 10,000 --
 * enough to clear the courier's own "high-value parcel" risk flags
 * without triggering the insurance premium bracket.
 */
export const SHIPROCKET_DECLARED_VALUE_CAP_INR = Number(process.env.SHIPROCKET_DECLARED_VALUE_CAP_INR ?? "10000");

export function cappedDeclaredValueInr(valueInr: number): number {
  return Math.max(1, Math.min(valueInr, SHIPROCKET_DECLARED_VALUE_CAP_INR));
}

export interface ShippingRateQuote {
  /** Courier company name, e.g. "Delhivery", "Bluedart". */
  carrier: string;
  /** The chargeable amount in paise, INCLUDING any ShipRocket mark-up but
   *  excluding GST (ShipRocket's rate API returns the pre-tax rate). */
  ratePaise: number;
  /** The courier's own id in ShipRocket, so booking can request this
   *  specific courier instead of auto-selecting. */
  courierCompanyId: number;
  /** ETA in days per ShipRocket. Null when the courier doesn't commit one. */
  estimatedDeliveryDays: number | null;
}

interface ShiprocketCourierOption {
  courier_company_id: number;
  courier_name: string;
  // ShipRocket returns the rate in rupees as a number (or sometimes string).
  rate: number | string;
  estimated_delivery_days?: string | number;
  // Only couriers with `is_surface_max_weight: false` (or similar flags) are
  // marked serviceable; the API filters these for us.
}

/**
 * Asks ShipRocket which couriers can deliver this parcel and at what rate.
 * Returns the cheapest option, or null when nothing is serviceable
 * (unreachable pincode, parcel too heavy, etc.). Callers should fall back to
 * the configured flat rate with a visible "estimated" marker, NOT silently.
 *
 * The returned amount is in PAISE even though ShipRocket's own API uses
 * rupees — paise is what the rest of our pricing code uses, and converting
 * at the boundary keeps the rest of checkout.ts unaware of the gateway.
 */
export async function getShippingRate(input: ShippingRateInput): Promise<ShippingRateQuote | null> {
  if (!isShiprocketConfigured()) return null;
  const token = await getToken();

  const params = new URLSearchParams({
    pickup_postcode: input.pickupPincode,
    delivery_postcode: input.dropPincode,
    weight: Math.max(0.5, input.weightKg).toFixed(2),
    cod: input.codEnabled ? "1" : "0",
    // Cap declared_value to keep the courier's insurance premium off
    // the quote. See cappedDeclaredValueInr.
    declared_value: cappedDeclaredValueInr(input.valueInr).toFixed(0),
  });

  const res = await fetch(`${CONFIG!.baseUrl}/courier/serviceability?${params.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(RATE_TIMEOUT_MS),
  });

  if (!res.ok) {
    // Log once; caller falls back.
    console.error(JSON.stringify({ event: "shiprocket.rate.failed", status: res.status, pickupPincode: input.pickupPincode, dropPincode: input.dropPincode }));
    return null;
  }
  const body = (await res.json().catch(() => ({}))) as {
    data?: {
      available_courier_companies?: ShiprocketCourierOption[];
      // ShipRocket also returns a `recommended_courier_company_id` field; we
      // deliberately pick cheapest instead of theirs (their recommendation
      // factors in a per-plan preference that may not align with ours).
    };
  };

  const options = body.data?.available_courier_companies ?? [];
  if (options.length === 0) return null;

  // Normalise rate to a number (ShipRocket is inconsistent about string vs number).
  const normalised = options
    .map((o) => ({ ...o, rateNum: typeof o.rate === "string" ? Number(o.rate) : o.rate }))
    .filter((o) => Number.isFinite(o.rateNum) && o.rateNum > 0);
  if (normalised.length === 0) return null;

  // Hard veto on air couriers — client directive 28 Nov 2026 after a
  // ₹81,900 test shipment booked Delhivery Air at ~₹1,425. Air rates
  // are 3-5× surface for GZ's artwork catchment and the aggregator
  // can't recoup them on any realistic sale. Surface + express are
  // both acceptable; air is not. The veto is name-based because
  // Shiprocket's API doesn't return a service-type field.
  const AIR_PATTERN = /\bair\b/i;
  const groundOnly = normalised.filter((o) => !AIR_PATTERN.test(o.courier_name));
  // Belt-and-braces: if literally every option is air (unusual but
  // possible for Jammu/Andaman routes), we fall back to the air
  // options rather than refusing to ship. Log so ops can see it.
  const selectable = groundOnly.length > 0 ? groundOnly : normalised;
  if (groundOnly.length === 0) {
    console.warn(JSON.stringify({ event: "shiprocket.rate.no_ground", pickupPincode: input.pickupPincode, dropPincode: input.dropPincode, rejected: normalised.map((o) => o.courier_name) }));
  }

  selectable.sort((a, b) => a.rateNum - b.rateNum);
  const cheapest = selectable[0]!;
  return {
    carrier: cheapest.courier_name,
    ratePaise: Math.round(cheapest.rateNum * 100),
    courierCompanyId: cheapest.courier_company_id,
    estimatedDeliveryDays:
      cheapest.estimated_delivery_days != null && cheapest.estimated_delivery_days !== ""
        ? Number(cheapest.estimated_delivery_days)
        : null,
  };
}

/**
 * Shiprocket's /orders/create/adhoc requires separate first-name and
 * last-name fields (billing_customer_name / billing_last_name, same for
 * pickup side on some accounts). Our data model carries a single `name`
 * string, so split on first whitespace. An empty last name passes
 * validation (the validator checks "present", not "non-empty").
 */
function splitName(full: string | null | undefined, prefix: "billing" | "shipping"): Record<string, string> {
  const safe = (full ?? "").trim();
  const space = safe.indexOf(" ");
  const first = space === -1 ? safe : safe.slice(0, space);
  const last = space === -1 ? "" : safe.slice(space + 1).trim();
  return {
    [`${prefix}_customer_name`]: first || "Customer",
    [`${prefix}_last_name`]: last,
  };
}

export async function bookShipment(input: ShipmentBookingInput): Promise<BookedShipment> {
  if (!isShiprocketConfigured()) {
    throw new Error("ShipRocket is not configured; no shipment was booked");
  }
  const token = await getToken();
  const progress = input.progress ?? (await createShiprocketOrder(input, token));
  if (!input.progress) await input.onProgress?.(progress);

  // Shiprocket's /orders/create/adhoc only creates the order record.
  // Without the two steps below, the shipment stays "NEW" in their
  // dashboard and nobody picks it up. Client-flagged 16 Nov 2026 as a
  // critical gap: the operator should NOT have to click Ship Now
  // manually. Assigning + requesting pickup is what actually dispatches
  // a courier.
  //
  // Both failures below are LOGGED and reported in the result, not thrown —
  // the Shiprocket order exists on their side, and the caller decides what
  // a courier that isn't coming means for its leg.
  let { awb, carrier } = progress;
  let pickupScheduledDate: string | null = null;
  let courierRequested = false;
  let failure: string | null = null;
  try {
    if (!awb) {
      // Courier assignment picks a specific courier and generates the AWB
      // barcode. We ALWAYS pick a courier ourselves — never let Shiprocket
      // auto-select — because their auto-select includes air couriers,
      // which the client has banned (28 Nov 2026: Delhivery Air booked
      // ₹1,425 on a ₹81,900 piece).
      //
      // If the caller passed a preferredCourierId (from a prior rate
      // quote), use that. Otherwise, fetch a quote inline now so we can
      // pick a ground-only courier — getShippingRate() already filters
      // air. Only if THAT also fails do we fall through to Shiprocket's
      // auto-select (which is the pre-veto behaviour — explicitly logged
      // as a last resort, not the happy path).
      let courierId = input.preferredCourierId;
      if (!courierId) {
        const quote = await getShippingRate({
          pickupPincode: input.pickup.pincode,
          dropPincode: input.dropoff.pincode,
          weightKg: input.weightKg,
          valueInr: input.valueInr,
        });
        if (quote) {
          courierId = quote.courierCompanyId;
        } else {
          console.warn(
            JSON.stringify({
              event: "shiprocket.courier.auto_fallback",
              orderReference: input.orderReference,
              reason: "no ground-only quote available; letting Shiprocket auto-select (may include air)",
            }),
          );
        }
      }
      const assigned = await assignCourier({
        shipmentId: progress.shiprocketShipmentId,
        ...(courierId ? { courierId } : {}),
        token,
      });
      awb = assigned.awb;
      carrier = assigned.courierName ?? carrier;
      if (awb) await input.onProgress?.({ ...progress, awb, carrier });
    }
    // Request pickup: tells the assigned courier to come. Without this
    // the AWB is generated but no one shows up.
    pickupScheduledDate = await requestPickup({ shipmentId: progress.shiprocketShipmentId, token });
    courierRequested = awb !== null;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.warn(
      JSON.stringify({
        event: "shiprocket.auto_ship.failed",
        orderReference: input.orderReference,
        shipmentId: progress.shiprocketShipmentId,
        error: failure,
      }),
    );
  }

  return {
    trackingId: awb ?? String(progress.shiprocketShipmentId),
    carrier,
    stage: "pickup",
    real: true,
    awb,
    shiprocketOrderId: progress.shiprocketOrderId,
    shiprocketShipmentId: progress.shiprocketShipmentId,
    pickupScheduledDate,
    courierRequested,
    failure,
  };
}

/** POST /orders/create/adhoc: the order record only, no courier yet. */
async function createShiprocketOrder(input: ShipmentBookingInput, token: string): Promise<ShipmentProgress> {
  // `pickup_location` MUST reference a Shiprocket-registered warehouse
  // on the account — Shiprocket's /orders/create/adhoc validator ignores
  // the per-order pickup_customer_name / _phone / _address fields when a
  // nickname is set, and uses the warehouse's registered address as the
  // true pickup point. (Earlier comment on this file claimed the opposite;
  // it was wrong, and a live order on 16 Nov 2026 shipped against the
  // wrong HQ address because of it.)
  //
  // Per-artist pickup nicknames are now registered via registerPickupLocation
  // and passed in via `input.pickupLocationNickname`. The env-level default
  // stays as a fallback for legs where there is no per-vendor nickname
  // (e.g., an aggregator return to GalleryZone HQ).
  const pickupLocationNickname = input.pickupLocationNickname ?? CONFIG!.pickupLocationName;
  const payload = {
    order_id: input.orderReference,
    order_date: new Date().toISOString(),
    pickup_location: pickupLocationNickname,

    // Per-order pickup = artist's studio for an inbound leg, aggregator's
    // gallery for an outbound leg. ShipRocket's courier is routed to this
    // address, not to the account-level pickup location.
    pickup_customer_name: input.pickup.name,
    pickup_phone: input.pickup.phone,
    pickup_address: input.pickup.line1,
    pickup_address_2: input.pickup.line2 ?? "",
    pickup_city: input.pickup.city,
    pickup_state: input.pickup.state,
    pickup_pincode: input.pickup.pincode,
    pickup_country: "India",

    // Shiprocket's /orders/create/adhoc validates billing_last_name as
    // required-present (empty string ok, undefined not). Our data model
    // stores the buyer's name as a single field, so we split on the
    // first space — "Yata Shiva Kumar" → first="Yata", last="Shiva Kumar".
    // Single-name buyers get first=name, last="" which also passes.
    // Discovered 16 Nov 2026 — 422 'billing_last_name: validation.present'
    // when reviving a real order's shipment booking.
    ...splitName(input.dropoff.name, "billing"),
    billing_phone: input.dropoff.phone,
    billing_address: input.dropoff.line1,
    billing_address_2: input.dropoff.line2 ?? "",
    billing_city: input.dropoff.city,
    billing_pincode: input.dropoff.pincode,
    billing_state: input.dropoff.state,
    billing_country: "India",
    billing_email: `${input.orderReference}@galleryzone.in`,
    shipping_is_billing: true,
    // Cap the declared value we send to Shiprocket at
    // SHIPROCKET_DECLARED_VALUE_CAP_INR (default Rs 10,000). The real
    // sale value lives on the tax invoice we URL-attach via
    // invoice_url; Shiprocket's own fields are for its rate / insurance
    // calcs, not for buyer-facing accounting. See cappedDeclaredValueInr.
    order_items: [
      { name: input.artworkTitle, sku: input.orderReference, units: 1, selling_price: cappedDeclaredValueInr(input.valueInr) },
    ],
    payment_method: "Prepaid",
    sub_total: cappedDeclaredValueInr(input.valueInr),
    // Freight the buyer paid. Shows under "Shipping Charges" on the AWB
    // label, used by Shiprocket's RTO / dispute UI to separate goods
    // value from shipping. Omit when the leg doesn't carry a buyer freight
    // charge; Shiprocket defaults the label field to 0 which is fine then.
    ...(input.shippingChargesInr && input.shippingChargesInr > 0
      ? { shipping_charges: input.shippingChargesInr }
      : {}),
    length: input.lengthCm ?? 30,
    breadth: input.breadthCm ?? 30,
    height: input.heightCm ?? 10,
    weight: Math.max(0.5, input.weightKg),
    // Shiprocket fetches this URL and prints the invoice onto the label
    // sheet so the courier attaches it to the parcel (B2C GST-compliant
    // shipment). Only sent when provided — inbound-only legs that carry
    // no sale skip it.
    ...(input.invoiceUrl ? { invoice_url: input.invoiceUrl } : {}),
    // The NIC 12-digit e-way bill number, when generated. Shiprocket
    // prints it on the shipping label — the courier driver carries
    // the physical bill (attached to the challan on the parcel) and
    // this field lets Shiprocket match the digital record.
    ...(input.ewayBillNo ? { ewaybill_no: input.ewayBillNo } : {}),
  };
  const res = await fetch(`${CONFIG!.baseUrl}/orders/create/adhoc`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
  });
  if (!res.ok) {
    // Pre-launch audit: 422 responses carry the specific field that was
    // rejected. Surface Shiprocket's message so operators don't have to
    // tail Railway logs to debug missing fields / unknown pickup location
    // nicknames / invalid pincodes. Capped at 500 chars so a malicious
    // reflected response can't blow up our own error trail.
    const detail = await res.text().catch(() => "");
    throw new Error(
      `ShipRocket order create failed (${res.status})${detail ? `: ${detail.slice(0, 500)}` : ""}`,
    );
  }
  const data = (await res.json()) as {
    awb_code?: string | null;
    courier_name?: string | null;
    shipment_id?: number;
    order_id?: number;
    message?: string;
  };
  // Some refusals (an unknown pickup location, say) come back as 200 with a
  // message and no ids. Nothing was booked, so this is a failure.
  if (!data.order_id || !data.shipment_id) {
    throw new Error(`ShipRocket order create returned no shipment${data.message ? `: ${data.message.slice(0, 500)}` : ""}`);
  }

  return {
    shiprocketOrderId: data.order_id,
    shiprocketShipmentId: data.shipment_id,
    // ShipRocket sends "" for a shipment with no courier yet.
    awb: data.awb_code || null,
    carrier: data.courier_name || null,
  };
}

interface AssignCourierResult {
  awb: string | null;
  courierName: string | null;
}

async function assignCourier(input: {
  shipmentId: number;
  courierId?: number;
  token: string;
}): Promise<AssignCourierResult> {
  const body: Record<string, unknown> = { shipment_id: input.shipmentId };
  if (input.courierId) body.courier_id = input.courierId;
  const res = await fetch(`${CONFIG!.baseUrl}/courier/assign/awb`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`courier/assign/awb failed (${res.status})${detail ? `: ${detail.slice(0, 400)}` : ""}`);
  }
  const data = (await res.json()) as {
    awb_assign_status?: number;
    response?: {
      data?: { awb_code?: string | null; courier_name?: string | null };
    };
  };
  return {
    awb: data.response?.data?.awb_code || null,
    courierName: data.response?.data?.courier_name || null,
  };
}

/**
 * Admin re-pickup: requests Shiprocket dispatch a courier for a
 * shipment that's in PICKUP EXCEPTION. Returns the newly-scheduled
 * pickup date string from Shiprocket, or null if it didn't name one.
 * Throws when Shiprocket isn't configured or when the call fails
 * for a reason the caller should surface to the admin.
 *
 * Idempotent on the Shiprocket side — repeat calls with the same
 * shipment_id collapse into one pickup request (their "Duplicate
 * request for pickup generation" response is treated as success
 * by `requestPickup`).
 */
export async function retryShiprocketPickup(shipmentId: number): Promise<string | null> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; re-pickup cannot be requested");
  return requestPickup({ shipmentId, token: await getToken() });
}

/** The pickup date ShipRocket scheduled, or null when the response names none. */
async function requestPickup(input: { shipmentId: number; token: string }): Promise<string | null> {
  const res = await fetch(`${CONFIG!.baseUrl}/courier/generate/pickup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.token}`,
    },
    body: JSON.stringify({ shipment_id: [input.shipmentId] }),
    signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // A resumed booking may ask twice. "Already in Pickup Queue." and
    // "Duplicate request for pickup generation" both mean the courier is coming.
    if (/(already in|duplicate request for) pickup/i.test(detail)) return null;
    throw new Error(`courier/generate/pickup failed (${res.status})${detail ? `: ${detail.slice(0, 400)}` : ""}`);
  }
  const data = (await res.json().catch(() => ({}))) as { response?: { pickup_scheduled_date?: string | null } };
  return data.response?.pickup_scheduled_date ?? null;
}

/**
 * Cancels an order on ShipRocket, so no courier collects it. Takes their order
 * id, not ours. Throws unless they accept it: a refund waits on this.
 */
export async function cancelShiprocketOrder(shiprocketOrderId: number): Promise<void> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; the order was not cancelled");
  const res = await fetch(`${CONFIG!.baseUrl}/orders/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ ids: [shiprocketOrderId] }),
    signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
  });
  // Documented as 204 with no body. Their errors carry a status_code, so check that too.
  const data = (await res.json().catch(() => ({}))) as { message?: string; status_code?: number };
  if (!res.ok || (data.status_code ?? 200) >= 300) {
    throw new Error(`orders/cancel failed (${data.status_code ?? res.status}): ${String(data.message ?? "").slice(0, 400)}`);
  }
}

/**
 * The printable label for a shipment that has an AWB. Null when ShipRocket
 * gives none: the label can still be printed from their dashboard.
 */
export async function generateShippingLabel(shipmentId: number): Promise<string | null> {
  try {
    const res = await fetch(`${CONFIG!.baseUrl}/courier/generate/label`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await getToken()}` },
      body: JSON.stringify({ shipment_id: [shipmentId] }),
      signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
    });
    const data = (await res.json()) as { label_url?: string | null };
    if (res.ok && data.label_url) return data.label_url;
    console.warn(JSON.stringify({ event: "shiprocket.label.failed", shipmentId, status: res.status }));
  } catch (error) {
    console.warn(JSON.stringify({ event: "shiprocket.label.failed", shipmentId, error: String(error) }));
  }
  return null;
}

// ShipRocket's webhook body carries a `current_status` string. We map it onto
// our four stages plus a separate fulfilment exception, per the fulfilment
// workflow doc §4.4. Names and ids checked against Shiprocket's public API docs
// (the "Shipment status codes" table and the webhook sample payload). Keys are
// normalised: trimmed, whitespace and dash runs become "_", then upper case
// ("Out For Delivery" -> OUT_FOR_DELIVERY).
//
// `stage: null` leaves the stage where it was, so RTO, NDR, lost and cancelled
// are never shown to the buyer as "in transit". A status we don't recognise
// has no entry at all, and the webhook leaves the shipment untouched.

/** Kept apart from the stage, so an exception never rewinds the main status. */
export type FulfilmentException = "ndr" | "rto" | "rto_delivered" | "lost" | "damaged" | "pickup_failed" | "delayed";

export interface WebhookStatus {
  stage: ShiprocketStage | null;
  exception: FulfilmentException | null;
}

const S = (stage: ShiprocketStage | null, exception: FulfilmentException | null = null): WebhookStatus => ({ stage, exception });

const STATUS_MAP: Record<string, WebhookStatus> = {
  // Booked, not collected yet. No order status change: "packed" is the
  // artist's call, not the courier's.
  NEW: S("pickup"),
  AWB_ASSIGNED: S("pickup"),
  LABEL_GENERATED: S("pickup"),
  MANIFEST_GENERATED: S("pickup"),
  PICKUP_SCHEDULED: S("pickup"),
  PICKUP_GENERATED: S("pickup"),
  "PICKUP_SCHEDULED/GENERATED": S("pickup"),
  PICKUP_QUEUED: S("pickup"),
  OUT_FOR_PICKUP: S("pickup"),
  PICKUP_EXCEPTION: S("pickup", "pickup_failed"),
  PICKUP_RESCHEDULED: S("pickup", "pickup_failed"),
  PICKUP_ERROR: S("pickup", "pickup_failed"),
  // With the courier.
  PICKED_UP: S("in_transit"),
  SHIPPED: S("in_transit"),
  IN_TRANSIT: S("in_transit"),
  REACHED_DESTINATION: S("in_transit"),
  REACHED_AT_DESTINATION: S("in_transit"),
  REACHED_AT_DESTINATION_HUB: S("in_transit"),
  SHIPMENT_DELAYED: S("in_transit", "delayed"),
  DELAYED: S("in_transit", "delayed"),
  MISROUTED: S("in_transit", "delayed"),
  OUT_FOR_DELIVERY: S("out_for_delivery"),
  DELIVERED: S("delivered"),
  // A failed delivery attempt.
  UNDELIVERED: S(null, "ndr"),
  NDR: S(null, "ndr"),
  CONTACT_CUSTOMER_CARE: S(null, "ndr"),
  // Going back to the artist.
  RTO_INITIATED: S(null, "rto"),
  RTO_ACKNOWLEDGED: S(null, "rto"),
  RTO_IN_TRANSIT: S(null, "rto"),
  RTO_NDR: S(null, "rto"),
  RTO_OFD: S(null, "rto"),
  RTO_DELIVERED: S(null, "rto_delivered"),
  LOST: S(null, "lost"),
  DESTROYED: S(null, "lost"),
  DISPOSED_OFF: S(null, "lost"),
  DAMAGED: S(null, "damaged"),
  // The shipment is void. The order stays as it is; an admin decides.
  CANCELED: S(null),
  CANCELLED: S(null),
  CANCELLATION_REQUESTED: S(null),
  CANCELLED_BEFORE_DISPATCHED: S(null),
};

/** Every status key we map, normalised. shiprocket.check.ts replays a fixture for each. */
export const KNOWN_WEBHOOK_STATUSES: readonly string[] = Object.keys(STATUS_MAP);

const PICKUP_REQUESTED = new Set(["PICKUP_SCHEDULED", "PICKUP_GENERATED", "PICKUP_SCHEDULED/GENERATED", "PICKUP_QUEUED", "OUT_FOR_PICKUP"]);

/** True for a status that only follows a pickup request; an AWB alone is not one. */
export function courierWasRequested(currentStatus: string): boolean {
  const stage = classifyWebhookStatus(currentStatus)?.stage;
  return PICKUP_REQUESTED.has(normaliseStatus(currentStatus)) || (Boolean(stage) && stage !== "pickup");
}

/** Null for a status we don't recognise: change nothing, log it. */
export function classifyWebhookStatus(currentStatus: string): WebhookStatus | null {
  const key = normaliseStatus(currentStatus);
  return Object.hasOwn(STATUS_MAP, key) ? STATUS_MAP[key]! : null;
}

const normaliseStatus = (status: string) => status.trim().replace(/[\s-]+/g, "_").toUpperCase();

/** Returns null for unknown or exception statuses: "don't change the stage". */
export function stageFromWebhook(currentStatus: string): ShiprocketStage | null {
  return classifyWebhookStatus(currentStatus)?.stage ?? null;
}

// ShipRocket's actual webhook verification is just a shared-secret header
// (the "Token" you set when configuring the webhook, sent back in whichever
// header name you chose — usually x-api-key). It is NOT an HMAC signature;
// their dashboard confirms this with the note "Token will be passed in HTTP
// header as per selected Auth Token Type". So compare constant-time against
// WEBHOOK_SECRET directly.
export function verifyWebhookSignature(_rawBody: string | Buffer, tokenHeader: string | null): boolean {
  // Hard refusal when the configured secret is empty — otherwise an
  // attacker could POST with no header and timingSafeEqual on two
  // empty buffers would return true (both length 0 → "equal"). Audit
  // 3.1, 28 Nov 2026. If an operator forgets to set the env var, the
  // webhook is simply closed rather than silently open.
  if (!CONFIG || !CONFIG.webhookSecret || CONFIG.webhookSecret.length === 0) return false;
  if (!tokenHeader) return false;
  const got = Buffer.from(tokenHeader, "utf8");
  const exp = Buffer.from(CONFIG.webhookSecret, "utf8");
  if (got.length !== exp.length) return false;
  return timingSafeEqual(got, exp);
}

// Kept exported in case we ever need to go back to HMAC signing (ShipRocket
// supports it for enterprise plans). Not used by the live webhook path.
export function verifyWebhookHmac(rawBody: string | Buffer, signatureHeader: string | null): boolean {
  if (!CONFIG || !CONFIG.webhookSecret || CONFIG.webhookSecret.length === 0) return false;
  if (!signatureHeader) return false;
  const expected = createHmac("sha256", CONFIG.webhookSecret).update(rawBody).digest("hex");
  const got = Buffer.from(signatureHeader, "utf8");
  const exp = Buffer.from(expected, "utf8");
  if (got.length !== exp.length) return false;
  return timingSafeEqual(got, exp);
}

export interface WebhookPayload {
  // The order_id we sent at booking time — holding-{id}, sale-{id},
  // return-{id} or order-{id}.
  order_id: string;
  // The webhook sends the AWB as `awb`, sometimes as a bare JSON number.
  // `awb_code` is the booking API's name for it; read both.
  awb?: string | number;
  awb_code?: string;
  current_status?: string;
  current_status_id?: number | string;
  // The courier's scan time as sent, e.g. "23 05 2023 11:43:52". Only used
  // in the de-duplication key, so it is never parsed.
  current_timestamp?: string;
  courier_name?: string;
}

/**
 * Push an e-way bill number onto an EXISTING Shiprocket shipment. Used
 * when EWB generation was retried after the shipment was already booked
 * (WhiteBooks was down at booking time). Without this, the courier's
 * label won't print the EWB number and a checkpoint stop becomes
 * possible.
 *
 * Shiprocket's docs suggest POST /external/orders/update with
 * { order_id, ewaybill_no }. Returns true on success, false on
 * failure — the caller logs and moves on; the EWB is still stamped on
 * our challan snapshot so the parcel's physical paperwork has it,
 * only Shiprocket's internal label view is out of sync. Audit 3.5.
 */
export async function pushEwayBillToShiprocket(input: {
  orderReference: string;
  ewayBillNo: string;
}): Promise<boolean> {
  if (!isShiprocketConfigured()) return false;
  const token = await getToken();
  try {
    const res = await fetch(`${CONFIG!.baseUrl}/orders/update`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        order_id: input.orderReference,
        ewaybill_no: input.ewayBillNo,
      }),
      signal: AbortSignal.timeout(BOOKING_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(
        JSON.stringify({
          event: "shiprocket.ewb_push.failed",
          orderReference: input.orderReference,
          status: res.status,
        }),
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "shiprocket.ewb_push.error",
        orderReference: input.orderReference,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return false;
  }
}
