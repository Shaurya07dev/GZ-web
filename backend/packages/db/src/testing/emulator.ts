// Firestore emulator harness for the `*.emulator.test.ts` suite (BH-11).
// Run with `npm run test:emulator`, which starts the emulator under the
// `demo-gz-test` project and points FIRESTORE_EMULATOR_HOST at it. A
// `demo-` project id has no real project behind it, so nothing here can
// reach production even when a credential happens to be on the machine.
//
// The seed builders write the same documents, in the same collections,
// that the real code paths write (submitArtwork, createOrder, auth's
// bootstrap). They skip the guards on purpose: a test that needs a pending
// order on a piece that has since sold elsewhere has to be able to build
// one. Keep them in step with collections.ts when a shape changes.

import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { DEFAULT_RATE_SEED, checkoutTotal, displayPriceOf, gstIncludedIn, type ArtworkStatus } from "@galleryzone/domain";
import { createDb } from "../client.ts";
import {
  Collections,
  artworkPricingCol,
  orderStatusEventsCol,
  type AddressDoc,
  type ArtworkDoc,
  type ArtworkPricingDoc,
  type ListingType,
  type OrderDoc,
  type PaymentDoc,
  type PublicProfileDoc,
  type RateConfigVersionDoc,
  type UserDoc,
  type UserRole,
} from "../collections.ts";
import { artworkReservationRef, RESERVATION_WINDOW_MS } from "../artwork-reservations.ts";
import { appendArtworkStatus, refreshListing } from "../listing-projection.ts";

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-gz-test";

/** The approved rate version every seeded artwork and order is priced with. */
export const TEST_RATE_VERSION_ID = "test-v1";
export const TEST_RATES = DEFAULT_RATE_SEED;

function emulatorHost(): string {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) {
    throw new Error("FIRESTORE_EMULATOR_HOST is not set. Run emulator tests through `npm run test:emulator`.");
  }
  if (!PROJECT_ID.startsWith("demo-")) {
    throw new Error(`Refusing to run emulator tests against project "${PROJECT_ID}": only demo- projects are allowed.`);
  }
  return host;
}

export function getTestDb(): Firestore {
  emulatorHost();
  return createDb(PROJECT_ID).db;
}

/** Deletes every document in the emulator's database. Call it before each test. */
export async function resetDb(): Promise<void> {
  const host = emulatorHost();
  const res = await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Emulator reset failed: ${res.status} ${await res.text()}`);
}

const now = () => FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp;

export interface SeedUserInput {
  uid?: string;
  role?: UserRole;
  name?: string;
  email?: string;
  /** createOrder refuses a buyer without a phone; pass null to test that. */
  phone?: string | null;
}

/**
 * users/{uid} plus one default address (createOrder needs both for a
 * customer). Role defaults to customer.
 */
export async function seedUser(db: Firestore, input: SeedUserInput = {}): Promise<{ uid: string; addressId: string }> {
  const uid = input.uid ?? db.collection(Collections.users).doc().id;
  const user: UserDoc = {
    firebaseUid: uid,
    role: input.role ?? "customer",
    status: "active",
    name: input.name ?? `Test ${uid}`,
    email: input.email ?? `${uid}@example.test`,
    phone: input.phone === undefined ? "+919800000000" : input.phone,
    createdAt: now(),
    lastLoginAt: null,
    roleGrants: [],
  };
  await db.collection(Collections.users).doc(uid).set(user);
  const address: AddressDoc = {
    userId: uid,
    line1: "1 Test Street",
    line2: null,
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    isDefault: true,
  };
  const addressRef = await db.collection(Collections.addresses).add(address);
  return { uid, addressId: addressRef.id };
}

/** An artist: users/{uid} with role artist, plus publicProfiles/{uid} (as auth's bootstrap writes). */
export async function seedArtist(db: Firestore, input: Omit<SeedUserInput, "role"> = {}): Promise<{ uid: string }> {
  const { uid } = await seedUser(db, { ...input, role: "artist" });
  const profile: PublicProfileDoc = {
    name: input.name ?? `Test ${uid}`,
    headline: null,
    bio: null,
    location: "Mumbai",
    profileImageUrl: null,
  };
  await db.collection(Collections.publicProfiles).doc(uid).set(profile);
  return { uid };
}

/** The approved rate version checkout reads. Idempotent. */
async function seedRates(db: Firestore): Promise<void> {
  const epoch = Timestamp.fromDate(new Date("2020-01-01"));
  const doc: RateConfigVersionDoc = {
    rates: TEST_RATES,
    effectiveFrom: epoch,
    proposedBy: "test-admin-1",
    proposedAt: epoch,
    approvedBy: "test-admin-2",
    approvedAt: epoch,
    approved: true,
    reason: "Emulator test seed",
  };
  await db.collection(Collections.rateConfigVersions).doc(TEST_RATE_VERSION_ID).set(doc);
}

export interface SeedArtworkInput {
  artistId: string;
  /** The latest status event. Defaults to marketplace (buyable). */
  status?: ArtworkStatus;
  artistPricePaise?: number;
  listingType?: ListingType;
  title?: string;
}

/**
 * An artwork the way submitArtwork leaves it: the public doc, the private
 * pricing/data doc, one status event and the listing projection. Also seeds
 * the approved rate version, so createOrder can run against it.
 */
export async function seedArtwork(db: Firestore, input: SeedArtworkInput): Promise<{ artworkId: string; displayPricePaise: number }> {
  await seedRates(db);
  const artworkRef = db.collection(Collections.artworks).doc();
  const artwork: ArtworkDoc = {
    productCode: `GZ-TEST-${artworkRef.id}`,
    artistId: input.artistId,
    title: input.title ?? "Test artwork",
    description: "Seeded by the emulator harness.",
    category: "painting",
    medium: "Acrylic on canvas",
    dimensions: "24 x 36 in",
    yearCreated: 2026,
    artworkType: null,
    paintingStyle: null,
    physical: null,
    insuranceOpted: false,
    exclusive: false,
    listingType: input.listingType ?? "marketplace_only",
    rarityType: null,
    coaCertificateNumber: null,
    coaIssuedAt: null,
    nfcLinkedAt: null,
    nfcLockedAt: null,
    insuranceNumber: null,
    insuranceStatus: null,
    editableUntil: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
    createdAt: now(),
  };
  await artworkRef.set(artwork);
  const pricing: ArtworkPricingDoc = { artistId: input.artistId, artistPricePaise: input.artistPricePaise ?? 1_000_000 };
  await db.collection(artworkPricingCol(artworkRef.id)).doc("data").set(pricing);
  await appendArtworkStatus(db, artworkRef.id, { status: input.status ?? "marketplace", changedBy: null, reason: "emulator test seed" });
  await refreshListing(db, artworkRef.id, TEST_RATES);
  return { artworkId: artworkRef.id, displayPricePaise: displayPriceOf(pricing.artistPricePaise, TEST_RATES) };
}

export interface SeedPendingOrderInput {
  customerId: string;
  artworkId: string;
  addressId: string;
  idempotencyKey?: string;
}

/**
 * What a successful createOrder leaves behind: the buyer's reservation on
 * the piece, the pending order, its first status event and the pending
 * payment keyed by idempotencyKey. Written directly, so it works even when
 * the piece is no longer for sale (the stale-order cases).
 */
export async function seedPendingOrder(
  db: Firestore,
  input: SeedPendingOrderInput,
): Promise<{ orderId: string; totalPaise: number; idempotencyKey: string }> {
  await seedRates(db);
  const pricingSnap = await db.collection(artworkPricingCol(input.artworkId)).doc("data").get();
  if (!pricingSnap.exists) throw new Error(`seedPendingOrder: no artwork ${input.artworkId}; seed it with seedArtwork first`);
  const pricing = pricingSnap.data() as ArtworkPricingDoc;
  const displayPrice = displayPriceOf(pricing.artistPricePaise, TEST_RATES);
  const checkout = checkoutTotal(displayPrice, TEST_RATES);
  const idempotencyKey = input.idempotencyKey ?? `test-${db.collection(Collections.payments).doc().id}`;

  await artworkReservationRef(db, input.artworkId).set({
    artworkId: input.artworkId,
    customerId: input.customerId,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + RESERVATION_WINDOW_MS),
  });

  const orderRef = db.collection(Collections.orders).doc();
  const order: OrderDoc = {
    artworkId: input.artworkId,
    customerId: input.customerId,
    addressId: input.addressId,
    displayPricePaise: checkout.displayPrice,
    gstPaise: gstIncludedIn(displayPrice, TEST_RATES),
    deliveryChargePaise: checkout.deliveryCharge,
    convenienceFeePaise: checkout.convenienceFee,
    convenienceGstPaise: checkout.convenienceGst,
    totalPaise: checkout.total,
    status: "pending",
    rateConfigVersionId: TEST_RATE_VERSION_ID,
    artistId: pricing.artistId,
    artistPricePaise: pricing.artistPricePaise,
    shippingQuote: null,
    createdAt: now(),
    couponCode: null,
    couponDiscountPaise: null,
  };
  await orderRef.set(order);
  await db.collection(orderStatusEventsCol(orderRef.id)).add({ status: "pending", changedAt: FieldValue.serverTimestamp() });

  const payment: PaymentDoc = {
    orderId: orderRef.id,
    provider: "razorpay",
    providerPaymentId: null,
    method: "simulated",
    amountPaise: checkout.total,
    idempotencyKey,
    status: "pending",
    rawWebhookPayload: null,
    createdAt: now(),
  };
  await db.collection(Collections.payments).doc(idempotencyKey).create(payment);
  return { orderId: orderRef.id, totalPaise: checkout.total, idempotencyKey };
}
