// Shiprocket bookings. Each exported function books ONE leg:
//   - bookInboundShipment     → artist studio → aggregator gallery
//   - bookOutboundOrderShipment → artist studio → marketplace buyer
//   (aggregator in-gallery sale pickup+dropoff is booked by
//    packages/db/src/aggregator-sales.ts directly, for historical reasons.)
//
// Each extracted so callers stay readable, and so a failed booking logs
// clearly without masking the parent operation's success.

import { Timestamp } from "firebase-admin/firestore";
import {
  COURIER_CLAIM_MS,
  Collections,
  completeShipmentBooking,
  courierBooked,
  courierPhone,
  findIndianState,
  getOrCreateArtistReturnDeliveryChallan,
  getOrCreateHoldingDeliveryChallan,
  type AddressDoc,
  type AggregatorHoldingDoc,
  type AggregatorSaleDoc,
  type ArtworkDoc,
  type Db,
  type DeliveryChallanParty,
  type OrderDoc,
  type ProfileDoc,
  type UserDoc,
} from "@galleryzone/db";
import { invoiceUrlForShiprocket } from "./invoices.controller.ts";
import { challanUrlForShiprocket } from "./delivery-challans.controller.ts";
import { bookShipment, generateShippingLabel, isShiprocketConfigured, pickupNicknameFor, registerPickupLocation } from "./shiprocket.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import {
  formatNicDate,
  maybeGenerateForHolding,
  maybeGenerateForOrder,
} from "./eway-bill/eway-bill-orchestrator.ts";

/**
 * Build the signed public Delivery Challan URL for Shiprocket to fetch
 * and print into the parcel. Returns undefined if PUBLIC_API_URL or the
 * webhook secret isn't configured — shipment still books, just without
 * the challan attached.
 */
function challanUrl(holdingId: string, leg: "inbound" | "return"): string | undefined {
  const publicApiUrl = process.env.PUBLIC_API_URL?.trim();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!publicApiUrl || !secret) return undefined;
  return challanUrlForShiprocket({ publicApiUrl, holdingId, leg, secret });
}

/**
 * GalleryZone's own identity as the consignor on every delivery
 * challan. Read from the same INVOICE_SELLER_* env vars the tax
 * invoice uses so the two documents stay in sync if we ever move
 * office. Pulled through process.env (rather than DI) so the
 * stamp-trigger can be called from non-controller code paths.
 */
function consignorIdentityFromEnv(): DeliveryChallanParty {
  return {
    legalName: process.env.INVOICE_SELLER_LEGAL_NAME?.trim() || "Galleryzone Private Limited",
    addressLine1: process.env.INVOICE_SELLER_ADDRESS_LINE1?.trim() || "GalleryZone Office",
    addressLine2: process.env.INVOICE_SELLER_ADDRESS_LINE2?.trim() || null,
    city: process.env.INVOICE_SELLER_CITY?.trim() || "Hyderabad",
    state: process.env.INVOICE_SELLER_STATE?.trim() || "Telangana",
    pincode: process.env.INVOICE_SELLER_PINCODE?.trim() || "502313",
    stateCode: process.env.INVOICE_SELLER_STATE_CODE?.trim().toUpperCase() || "TS",
    gstin: process.env.INVOICE_SELLER_GSTIN?.trim() || null,
  };
}

/**
 * Lazily register a vendor's (artist or aggregator) address as a
 * Shiprocket pickup location if we haven't already. Stores the resulting
 * nickname on their profile so subsequent orders don't re-register.
 *
 * The pickup_location nickname is what Shiprocket actually uses to decide
 * the pickup address; without this every pickup would default to the
 * account-level nickname (GalleryZone HQ) and the courier would go to
 * the wrong place.
 *
 * Works for both roles because the ProfileDoc shape is the same for
 * artists and aggregators (both carry pickup* fields + the
 * shiprocketPickupNickname stash). Called from every outbound booking
 * (inbound uses the artist as pickup; aggregator sale + return use the
 * aggregator as pickup; outbound order uses the artist as pickup).
 */
async function ensurePickupNickname(
  db: Db,
  role: "artist" | "aggregator",
  userId: string,
  user: UserDoc | undefined,
  profile: ProfileDoc | undefined,
): Promise<string> {
  const existing = profile?.shiprocketPickupNickname;
  if (existing) return existing;
  if (!profile?.pickupLine1 || !profile.pickupPincode) {
    throw new Error(`${role} ${userId} has no pickup address`);
  }
  if (!user?.phone) {
    throw new Error(`${role} ${userId} has no phone on file`);
  }
  const nickname = pickupNicknameFor(role, userId);
  await registerPickupLocation({
    nickname,
    name: profile.companyName ?? user?.name ?? `GalleryZone ${role}`,
    email: user?.email ?? "support@galleryzone.in",
    phone: user.phone,
    addressLine1: profile.pickupLine1,
    addressLine2: profile.pickupLine2 ?? "",
    city: profile.pickupCity ?? "",
    state: profile.pickupState ?? "",
    pincode: profile.pickupPincode,
  });
  // Persist so next time we skip the API call. Also stamp
  // shiprocketPickupRegisteredAt so admin can see which addresses are
  // registered but not yet OTP-verified on Shiprocket's dashboard —
  // the unverified ones cause PICKUP EXCEPTION at courier time.
  await db
    .collection(`users/${userId}/profile`)
    .doc("data")
    .set(
      {
        shiprocketPickupNickname: nickname,
        shiprocketPickupRegisteredAt: Timestamp.now(),
      },
      { merge: true },
    );
  return nickname;
}

/**
 * Build the signed public invoice URL for Shiprocket to fetch and print
 * onto the parcel label. Returns undefined if the env isn't configured —
 * shipment still books, just without the invoice attached, which is the
 * old behaviour.
 */
function outboundInvoiceUrl(orderId: string): string | undefined {
  const publicApiUrl = process.env.PUBLIC_API_URL?.trim();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!publicApiUrl || !secret) return undefined;
  return invoiceUrlForShiprocket({ publicApiUrl, orderId, secret });
}

export async function bookInboundShipment(
  db: Db,
  holdingId: string,
  artworkId: string,
  aggregatorId: string,
  ewayBillService: EwayBillService | null = null,
): Promise<void> {
  // Without credentials there is nothing to book (the wrapper no longer fakes a
  // demo id), so stop before reading anything. Callers log this; the
  // reservation itself still stands.
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; inbound booking was not created");
  const [artworkSnap, aggProfileSnap, aggUserSnap] = await Promise.all([
    db.collection(Collections.artworks).doc(artworkId).get(),
    db.collection(`users/${aggregatorId}/profile`).doc("data").get(),
    db.collection(Collections.users).doc(aggregatorId).get(),
  ]);
  const artwork = artworkSnap.data() as ArtworkDoc | undefined;
  if (!artwork) throw new Error(`booking: no artwork ${artworkId}`);

  // Where does the piece physically live right now?
  // If a previous aggregator held it (and either returned it or had their
  // 30-day cycle expire without returning), it is still at THAT aggregator's
  // gallery. The courier must pickup from the previous holder, not the
  // artist. Client-flagged 16 Nov 2026 as a workflow truth: "After 30 days
  // the piece stays at the aggregator. When another aggregator reserves,
  // pickup goes from the first aggregator to the new one."
  const priorHoldingsSnap = await db
    .collection(Collections.aggregatorHoldings)
    .where("artworkId", "==", artworkId)
    .get();
  const priorAggregators = priorHoldingsSnap.docs
    .map((d) => d.data() as { aggregatorId?: string; assignedAt?: FirebaseFirestore.Timestamp })
    .filter((h) => h.aggregatorId && h.aggregatorId !== aggregatorId)
    .sort((a, b) => (b.assignedAt?.toMillis() ?? 0) - (a.assignedAt?.toMillis() ?? 0));
  const priorAggregatorId = priorAggregators[0]?.aggregatorId;

  const aggProfile = aggProfileSnap.data() as ProfileDoc | undefined;
  const aggUser = aggUserSnap.data() as UserDoc | undefined;

  // Resolve the pickup party — previous aggregator OR the artist for the
  // first ever reservation on this piece.
  type PickupResolution = {
    role: "artist" | "aggregator";
    userId: string;
    user: UserDoc | undefined;
    profile: ProfileDoc | undefined;
  };
  let pickup: PickupResolution;
  if (priorAggregatorId) {
    const [pSnap, uSnap] = await Promise.all([
      db.collection(`users/${priorAggregatorId}/profile`).doc("data").get(),
      db.collection(Collections.users).doc(priorAggregatorId).get(),
    ]);
    pickup = {
      role: "aggregator",
      userId: priorAggregatorId,
      user: uSnap.data() as UserDoc | undefined,
      profile: pSnap.data() as ProfileDoc | undefined,
    };
  } else {
    const [pSnap, uSnap] = await Promise.all([
      db.collection(`users/${artwork.artistId}/profile`).doc("data").get(),
      db.collection(Collections.users).doc(artwork.artistId).get(),
    ]);
    pickup = {
      role: "artist",
      userId: artwork.artistId,
      user: uSnap.data() as UserDoc | undefined,
      profile: pSnap.data() as ProfileDoc | undefined,
    };
  }

  if (!pickup.profile?.pickupLine1 || !pickup.profile.pickupPincode) {
    throw new Error(`booking: ${pickup.role} ${pickup.userId} has no pickup address`);
  }
  const pickupPhone = courierPhone(pickup.user?.phone);
  if (!pickupPhone) throw new Error(`booking: ${pickup.role} ${pickup.userId} has no mobile number on file`);
  // Register the pickup party as a Shiprocket warehouse. Works for both
  // artists AND aggregators via ensurePickupNickname.
  const pickupNickname = await ensurePickupNickname(
    db,
    pickup.role,
    pickup.userId,
    pickup.user,
    pickup.profile,
  );
  // Stamp the Rule 55 delivery challan BEFORE handing to Shiprocket.
  // The challan is what legally travels with the parcel on this non-
  // sale leg (Section 31(7) — display / sale-on-approval is not a
  // supply, so a tax invoice doesn't apply). getOrCreate... is
  // idempotent so a retried booking re-uses the same challan number.
  const challan = await getOrCreateHoldingDeliveryChallan(db, {
    holdingId,
    leg: "inbound",
    consignor: consignorIdentityFromEnv(),
    transport: {
      mode: "Courier",
      transporterName: "Shiprocket",
      vehicleOrDocket: "AWB pending — assigned by courier on pickup",
    },
  });
  const inboundChallanUrl = challanUrl(holdingId, "inbound");

  // E-way bill (value ≥ ₹50,000). The challan's consignor + consignee
  // blocks already have the correct addresses frozen at stamp time —
  // reuse them so the EWB payload matches what the challan PDF prints.
  // On failure the shipment proceeds without a bill; admin can retry
  // from /admin/eway-bills. The ewbNo (if issued) is passed to
  // Shiprocket so it prints on the shipping label.
  const consignorPincode = Number(challan.consignor.pincode) || 0;
  const consigneePincode = Number(challan.consignee.pincode) || 0;
  const consignorStateCode = challan.consignor.stateCode ?? "";
  const consigneeStateCode = challan.consignee.stateCode ?? "";
  const totalValuePaise = artwork.listing?.displayPricePaise ?? 0;
  const ewbNo = consignorStateCode && consigneeStateCode
    ? await maybeGenerateForHolding({
        db,
        service: ewayBillService,
        holdingId,
        leg: "inbound",
        input: {
          subject: { kind: "holding_inbound", holdingId },
          docType: "CHL",
          docNo: challan.number,
          docDate: formatNicDate(challan.challanDate.toDate()),
          totalValuePaise,
          from: {
            gstin: challan.consignor.gstin ?? "",
            tradeName: challan.consignor.legalName,
            addressLine1: challan.consignor.addressLine1,
            addressLine2: challan.consignor.addressLine2,
            place: challan.consignor.city,
            pincode: consignorPincode,
            stateCode: consignorStateCode,
          },
          to: {
            gstin: challan.consignee.gstin ?? "",
            tradeName: challan.consignee.legalName,
            addressLine1: challan.consignee.addressLine1,
            addressLine2: challan.consignee.addressLine2,
            place: challan.consignee.city,
            pincode: consigneePincode,
            stateCode: consigneeStateCode,
          },
          transportDistanceKm: 100, // conservative default; Shiprocket's quote isn't on this path
          item: {
            description: artwork.title,
            // HSN 9701 = paintings & drawings; 9703 = sculpture.
            hsnCode: "9701",
            gstRatePercent: 12,
          },
          initiatedBy: null,
        },
      })
    : null;

  const booked = await bookShipment({
    orderReference: `holding-${holdingId}`,
    pickupLocationNickname: pickupNickname,
    pickup: {
      name:
        pickup.profile?.companyName ??
        pickup.user?.name ??
        (pickup.role === "artist" ? "GalleryZone Artist" : "GalleryZone Aggregator"),
      phone: pickupPhone,
      line1: pickup.profile.pickupLine1,
      line2: pickup.profile.pickupLine2,
      city: pickup.profile.pickupCity ?? "",
      state: pickup.profile.pickupState ?? "",
      pincode: pickup.profile.pickupPincode,
    },
    dropoff: {
      name: aggProfile?.companyName ?? aggUser?.name ?? "Aggregator",
      phone: aggUser?.phone ?? "0000000000",
      line1: aggProfile?.pickupLine1 ?? "",
      line2: aggProfile?.pickupLine2,
      city: aggProfile?.pickupCity ?? "",
      state: aggProfile?.pickupState ?? "",
      pincode: aggProfile?.pickupPincode ?? "",
    },
    weightKg: artwork.physical?.weightKg ?? 2,
    artworkTitle: artwork.title,
    valueInr: Math.round(artwork.listing?.displayPricePaise ? artwork.listing.displayPricePaise / 100 : 1),
    // Delivery challan URL — Shiprocket fetches + prints it onto the
    // parcel. If PUBLIC_API_URL isn't set, the leg ships without it
    // and the challan has to be downloaded from admin manually.
    ...(inboundChallanUrl ? { invoiceUrl: inboundChallanUrl } : {}),
    ...(ewbNo ? { ewayBillNo: ewbNo } : {}),
  });
  // Mirror what the webhook writes, so the UI tracker lights up immediately
  // (the AWB is already issued by this point; the webhook will push stage
  // transitions as the courier moves the parcel).
  await db
    .collection(Collections.aggregatorHoldings)
    .doc(holdingId)
    .set(
      {
        inboundShiprocketStage: booked.stage,
        inboundShiprocketShipmentId: booked.shiprocketShipmentId,
        inboundShiprocketOrderId: booked.shiprocketOrderId,
        inboundTrackingId: booked.trackingId,
        inboundCarrier: booked.carrier,
        inboundTrackedAt: Timestamp.now(),
      },
      { merge: true },
    );
}

/** Another caller holds the claim: nothing failed, and nothing is booked yet. */
export class BookingInProgressError extends Error {}

/** The order, claimed for this caller to book; null when there is nothing left to book. */
function claimOutboundBooking(db: Db, orderId: string): Promise<OrderDoc | null> {
  const ref = db.collection(Collections.orders).doc(orderId);
  return db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as OrderDoc | undefined;
    if (!order) throw new Error(`booking: no order ${orderId}`);
    // Booked already, or past needing a courier (refunded, called off for a refund, or handed over).
    if (courierBooked(order) || order.shiprocketCancelledAt || order.status === "cancelled" || order.status === "transit" || order.status === "delivered") return null;
    if (order.status !== "packed") {
      throw new Error(`booking: order ${orderId} is ${order.status}; the courier is booked at Ready to ship`);
    }
    if ((order.bookingClaimedUntil?.toMillis() ?? 0) > Date.now()) {
      throw new BookingInProgressError(`booking: order ${orderId} is already being booked`);
    }
    tx.update(ref, { bookingClaimedUntil: Timestamp.fromMillis(Date.now() + COURIER_CLAIM_MS) });
    return order;
  });
}

/**
 * Books the artist → buyer leg of a marketplace order, once the artist has
 * marked it Ready to ship (BH-12), with the parcel they measured. Keyed by
 * `order-<orderId>` so the courier webhook can route events back to the Order.
 *
 * Books once per order: ShipRocket's ids are saved as soon as it has the order,
 * and a later call carries on from there instead of creating another. Throws
 * until a courier is actually coming, so every caller retries or reports it.
 * An order whose courier is booked, or that is cancelled or handed over, is left
 * alone (false); one that isn't packed yet throws; and of two concurrent calls
 * only one books (the other throws BookingInProgressError).
 */
export async function bookOutboundOrderShipment(
  db: Db,
  orderId: string,
  ewayBillService: EwayBillService | null = null,
): Promise<boolean> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; outbound order booking was not created");

  const order = await claimOutboundBooking(db, orderId);
  if (!order) return false;
  try {
    await bookClaimedOrder(db, orderId, order, ewayBillService);
    return true;
  } catch (error) {
    // Free the claim so a retry doesn't wait it out. A failed release only delays the retry.
    await db.collection(Collections.orders).doc(orderId).update({ bookingClaimedUntil: null }).catch(() => undefined);
    throw error;
  }
}

async function bookClaimedOrder(db: Db, orderId: string, order: OrderDoc, ewayBillService: EwayBillService | null): Promise<void> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  // ShipRocket already has this order: an earlier attempt stopped part-way.
  const progress = order.shiprocketOrderId && order.shiprocketShipmentId
    ? {
        shiprocketOrderId: order.shiprocketOrderId,
        shiprocketShipmentId: order.shiprocketShipmentId,
        awb: order.shiprocketTrackingId ?? null,
        carrier: order.shiprocketCarrier ?? null,
      }
    : undefined;
  const [artworkSnap, addressSnap, buyerSnap] = await Promise.all([
    db.collection(Collections.artworks).doc(order.artworkId).get(),
    db.collection(Collections.addresses).doc(order.addressId).get(),
    db.collection(Collections.users).doc(order.customerId).get(),
  ]);
  const artwork = artworkSnap.data() as ArtworkDoc | undefined;
  const address = addressSnap.data() as (AddressDoc & { userId?: string }) | undefined;
  const buyer = buyerSnap.data() as UserDoc | undefined;
  if (!artwork) throw new Error(`booking: no artwork ${order.artworkId}`);
  if (!address) throw new Error(`booking: no address ${order.addressId}`);

  const [artistProfileSnap, artistUserSnap] = await Promise.all([
    db.collection(`users/${artwork.artistId}/profile`).doc("data").get(),
    db.collection(Collections.users).doc(artwork.artistId).get(),
  ]);
  const artistProfile = artistProfileSnap.data() as ProfileDoc | undefined;
  const artistUser = artistUserSnap.data() as UserDoc | undefined;
  if (!artistProfile?.pickupLine1 || !artistProfile.pickupPincode) {
    throw new Error(`booking: artist ${artwork.artistId} has no pickup address`);
  }
  const artistPhone = courierPhone(artistUser?.phone);
  if (!artistPhone) throw new Error(`booking: artist ${artwork.artistId} has no mobile number on file`);
  const buyerPhone = buyer?.phone?.trim();
  if (!buyerPhone) throw new Error(`booking: buyer ${order.customerId} has no phone on file`);

  // Lazy-register the artist as a Shiprocket pickup location if we haven't
  // already. Without this the courier would be routed to GalleryZone HQ.
  const pickupNickname = await ensurePickupNickname(
    db,
    "artist",
    artwork.artistId,
    artistUser,
    artistProfile,
  );

  // E-way bill for marketplace orders ≥ ₹50,000 (audit 1.1). The tax
  // invoice is the shipping document (no challan on the artist→buyer
  // leg), so docType=INV + invoice number. Needs the invoice snapshot
  // to be stamped already — settlement/markPaid is what stamps it, and
  // this function is called post-paid, so it should be present. If
  // missing, skip and log (admin will see the gap in /admin/eway-bills).
  // The EWB service expects the two-letter postal code (e.g. "TS"),
  // not the NIC numeric code — `findIndianState` resolves either
  // free-text state name or the two-letter code to the canonical meta.
  const consignorStateMeta = findIndianState(artistProfile.pickupState ?? "");
  const consigneeStateMeta = findIndianState(address.state);
  let outboundEwbNo: string | null = null;
  if (
    !progress &&
    ewayBillService &&
    order.invoice?.number &&
    consignorStateMeta &&
    consigneeStateMeta
  ) {
    outboundEwbNo = await maybeGenerateForOrder({
      db,
      service: ewayBillService,
      orderId,
      input: {
        subject: { kind: "order_shipment", orderId },
        docType: "INV",
        docNo: order.invoice.number,
        docDate: formatNicDate(order.invoice.issuedAt.toDate()),
        totalValuePaise: order.totalPaise,
        from: {
          gstin: order.invoice.soldBy?.gstin ?? order.invoice.seller.gstin ?? "",
          tradeName: artistUser?.name ?? order.invoice.seller.legalName,
          addressLine1: artistProfile.pickupLine1,
          addressLine2: artistProfile.pickupLine2 ?? null,
          place: artistProfile.pickupCity ?? "",
          pincode: Number(artistProfile.pickupPincode) || 0,
          stateCode: consignorStateMeta.code,
        },
        to: {
          gstin: "",
          tradeName: buyer?.name ?? "GalleryZone Buyer",
          addressLine1: address.line1,
          addressLine2: address.line2 ?? null,
          place: address.city,
          pincode: Number(address.pincode) || 0,
          stateCode: consigneeStateMeta.code,
        },
        transportDistanceKm: 100, // Shiprocket does the real distance; conservative default
        item: {
          description: artwork.title,
          hsnCode: "9701", // paintings & drawings; 9703 for sculpture — close enough for EWB
          gstRatePercent: 12,
        },
        initiatedBy: null,
      },
    });
  }

  const booked = await bookShipment({
    orderReference: `order-${orderId}`,
    ...(progress ? { progress } : {}),
    onProgress: async (saved) => {
      await orderRef.set(
        {
          shiprocketOrderId: saved.shiprocketOrderId,
          shiprocketShipmentId: saved.shiprocketShipmentId,
          courierPending: true,
          ...(saved.awb ? { shiprocketTrackingId: saved.awb, shiprocketCarrier: saved.carrier } : {}),
        },
        { merge: true },
      );
    },
    ...(outboundEwbNo ? { ewayBillNo: outboundEwbNo } : {}),
    pickupLocationNickname: pickupNickname,
    // Price-drift mitigation: use the exact courier from the quote the
    // buyer paid against. Within a few seconds of settlement this courier
    // is almost always still available at the same rate; passing the id
    // forces Shiprocket to use it rather than re-picking cheapest.
    ...(order.shippingQuote?.courierCompanyId
      ? { preferredCourierId: order.shippingQuote.courierCompanyId }
      : {}),
    pickup: {
      name: artistUser?.name ?? "GalleryZone Artist",
      phone: artistPhone,
      line1: artistProfile.pickupLine1,
      line2: artistProfile.pickupLine2,
      city: artistProfile.pickupCity ?? "",
      state: artistProfile.pickupState ?? "",
      pincode: artistProfile.pickupPincode,
    },
    dropoff: {
      name: buyer?.name ?? "GalleryZone Buyer",
      phone: buyerPhone,
      line1: address.line1,
      line2: address.line2 ?? null,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
    },
    // The packed parcel. An order an admin moved to packed by hand has none.
    weightKg: order.packing?.weightKg ?? artwork.physical?.weightKg ?? 2,
    ...(order.packing ? { lengthCm: order.packing.lengthCm, breadthCm: order.packing.breadthCm, heightCm: order.packing.heightCm } : {}),
    artworkTitle: artwork.title,
    valueInr: Math.max(1, Math.round(order.totalPaise / 100)),
    // Freight the buyer paid on this order. Prints under "Shipping
    // Charges" on the AWB label so the courier sees the itemised amount
    // (not GalleryZone's own courier cost). Rounded to whole rupees --
    // the real paise figure lives on the tax invoice, label only needs
    // the gist.
    ...(order.deliveryChargePaise > 0
      ? { shippingChargesInr: Math.round(order.deliveryChargePaise / 100) }
      : {}),
    // Tax invoice URL — Shiprocket fetches + prints it onto the label
    // sheet so the courier attaches it to the box. Optional: if PUBLIC_API_URL
    // or the webhook secret isn't set, the shipment books without an
    // invoice attached (legacy behaviour — admin can download and attach
    // manually).
    ...(outboundInvoiceUrl(orderId) ? { invoiceUrl: outboundInvoiceUrl(orderId)! } : {}),
  });

  // Same mirror pattern as the inbound booking — the webhook will push
  // stage transitions as the courier moves the parcel.
  await orderRef.set(
    {
      shiprocketOrderId: booked.shiprocketOrderId,
      shiprocketShipmentId: booked.shiprocketShipmentId,
      // The AWB only: a shipment id shown as a tracking number can't be tracked.
      ...(booked.awb ? { shiprocketTrackingId: booked.awb, shiprocketCarrier: booked.carrier } : {}),
      courierPending: !booked.courierRequested,
      bookingClaimedUntil: null,
      ...(booked.courierRequested
        ? {
            shiprocketStage: booked.stage,
            shiprocketTrackedAt: Timestamp.now(),
            pickupScheduledDate: booked.pickupScheduledDate,
            estimatedDeliveryDate: estimatedDeliveryDate(booked.pickupScheduledDate, order.shippingQuote?.estimatedDeliveryDays),
            bookingFailed: false,
          }
        : {}),
    },
    { merge: true },
  );
  if (!booked.courierRequested) {
    throw new Error(`ShipRocket has order-${orderId} but no courier is coming: ${booked.failure ?? "no AWB was assigned"}`);
  }
  // A queued retry is done with, whoever booked it. The sweep also clears it.
  await completeShipmentBooking(db, "outbound_order", orderId).catch(() => undefined);

  // After the booking is on record: a slow or missing label must not lose it.
  const labelUrl = booked.awb ? await generateShippingLabel(booked.shiprocketShipmentId) : null;
  if (labelUrl) await orderRef.set({ shiprocketLabelUrl: labelUrl }, { merge: true });
}

/** The pickup day (today when ShipRocket named none) plus the quoted courier days. */
function estimatedDeliveryDate(pickupScheduledDate: string | null, days: number | null | undefined): string | null {
  if (!days) return null;
  const pickup = Date.parse(pickupScheduledDate?.slice(0, 10) ?? "") || Date.now();
  return new Date(pickup + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Books the aggregator gallery → buyer leg for a sale recorded at the
 * gallery. Keyed by `sale-<saleId>` so the webhook controller routes
 * events back to the AggregatorSaleDoc the sale lives on. The pickup is
 * the aggregator's own gallery (profile.pickup*); the drop is the buyer
 * address the sale was recorded with.
 *
 * Only called for courier mode — self-pickup means the buyer collects at
 * the gallery and no Shiprocket is needed. 9 Nov 2026.
 */
export async function bookOutboundAggregatorSaleShipment(db: Db, saleId: string): Promise<void> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; aggregator sale booking was not created");

  const saleSnap = await db.collection(Collections.aggregatorSales).doc(saleId).get();
  const sale = saleSnap.data() as AggregatorSaleDoc | undefined;
  if (!sale) throw new Error(`booking: no sale ${saleId}`);
  if (!sale.deliveryAddressLine1 || !sale.deliveryCity || !sale.deliveryState || !sale.deliveryPincode) {
    throw new Error(`booking: sale ${saleId} has no structured delivery address`);
  }

  const holdingSnap = await db.collection(Collections.aggregatorHoldings).doc(sale.holdingId).get();
  const holding = holdingSnap.data() as AggregatorHoldingDoc | undefined;
  if (!holding) throw new Error(`booking: no holding ${sale.holdingId}`);

  const [artworkSnap, aggProfileSnap, aggUserSnap] = await Promise.all([
    db.collection(Collections.artworks).doc(holding.artworkId).get(),
    db.collection(`users/${holding.aggregatorId}/profile`).doc("data").get(),
    db.collection(Collections.users).doc(holding.aggregatorId).get(),
  ]);
  const artwork = artworkSnap.data() as ArtworkDoc | undefined;
  const aggProfile = aggProfileSnap.data() as ProfileDoc | undefined;
  const aggUser = aggUserSnap.data() as UserDoc | undefined;
  if (!artwork) throw new Error(`booking: no artwork ${holding.artworkId}`);
  if (!aggProfile?.pickupLine1 || !aggProfile.pickupPincode) {
    throw new Error(`booking: aggregator ${holding.aggregatorId} has no pickup address`);
  }
  // Pickup is the aggregator's gallery — register them as a Shiprocket
  // pickup warehouse if we haven't already.
  const pickupNickname = await ensurePickupNickname(
    db,
    "aggregator",
    holding.aggregatorId,
    aggUser,
    aggProfile,
  );

  const booked = await bookShipment({
    orderReference: `sale-${saleId}`,
    pickupLocationNickname: pickupNickname,
    pickup: {
      name: aggProfile.companyName ?? aggUser?.name ?? "GalleryZone Aggregator",
      phone: aggUser?.phone ?? "0000000000",
      line1: aggProfile.pickupLine1,
      line2: aggProfile.pickupLine2,
      city: aggProfile.pickupCity ?? "",
      state: aggProfile.pickupState ?? "",
      pincode: aggProfile.pickupPincode,
    },
    dropoff: {
      name: sale.buyerName,
      phone: sale.buyerPhone ?? "0000000000",
      line1: sale.deliveryAddressLine1,
      line2: sale.deliveryAddressLine2 ?? null,
      city: sale.deliveryCity,
      state: sale.deliveryState,
      pincode: sale.deliveryPincode,
    },
    weightKg: artwork.physical?.weightKg ?? 2,
    artworkTitle: artwork.title,
    valueInr: Math.max(1, Math.round(sale.soldPricePaise / 100)),
  });

  await db.collection(Collections.aggregatorSales).doc(saleId).set(
    {
      shiprocketStage: booked.stage,
      trackingId: booked.trackingId,
      carrier: booked.carrier,
      trackedAt: Timestamp.now(),
    },
    { merge: true },
  );
}

/**
 * Books the return leg (aggregator gallery → artist studio) when an
 * aggregator returns an unsold piece. Keyed by `holding-<holdingId>` so
 * it shares the same tracking row the inbound booking wrote — the
 * webhook controller already handles the inbound stage field, and a
 * return naturally overwrites it (the holding is leaving the aggregator
 * anyway). Fire-and-forget. 9 Nov 2026.
 */
export async function bookReturnShipment(
  db: Db,
  holdingId: string,
  ewayBillService: EwayBillService | null = null,
): Promise<void> {
  if (!isShiprocketConfigured()) throw new Error("ShipRocket is not configured; return booking was not created");

  const holdingSnap = await db.collection(Collections.aggregatorHoldings).doc(holdingId).get();
  const holding = holdingSnap.data() as AggregatorHoldingDoc | undefined;
  if (!holding) throw new Error(`booking: no holding ${holdingId}`);

  const [artworkSnap, aggProfileSnap, aggUserSnap] = await Promise.all([
    db.collection(Collections.artworks).doc(holding.artworkId).get(),
    db.collection(`users/${holding.aggregatorId}/profile`).doc("data").get(),
    db.collection(Collections.users).doc(holding.aggregatorId).get(),
  ]);
  const artwork = artworkSnap.data() as ArtworkDoc | undefined;
  const aggProfile = aggProfileSnap.data() as ProfileDoc | undefined;
  const aggUser = aggUserSnap.data() as UserDoc | undefined;
  if (!artwork) throw new Error(`booking: no artwork ${holding.artworkId}`);

  const [artistProfileSnap, artistUserSnap] = await Promise.all([
    db.collection(`users/${artwork.artistId}/profile`).doc("data").get(),
    db.collection(Collections.users).doc(artwork.artistId).get(),
  ]);
  const artistProfile = artistProfileSnap.data() as ProfileDoc | undefined;
  const artistUser = artistUserSnap.data() as UserDoc | undefined;

  if (!aggProfile?.pickupLine1 || !aggProfile.pickupPincode) {
    throw new Error(`booking: aggregator ${holding.aggregatorId} has no pickup address`);
  }
  // Drop: the artist's chosen address from the return request — stamped on
  // the holding when the Razorpay quote was taken. Falls back to the
  // artist's default pickup profile if, for any reason, the stamp is
  // absent (e.g. an admin manually revived a return).
  const dropAddress = holding.returnDropAddress
    ? {
        name: holding.returnDropAddress.name,
        phone: holding.returnDropAddress.phone ?? "0000000000",
        line1: holding.returnDropAddress.line1,
        line2: holding.returnDropAddress.line2,
        city: holding.returnDropAddress.city,
        state: holding.returnDropAddress.state,
        pincode: holding.returnDropAddress.pincode,
      }
    : artistProfile?.pickupLine1 && artistProfile.pickupPincode
      ? {
          name: artistUser?.name ?? "GalleryZone Artist",
          phone: artistUser?.phone ?? "0000000000",
          line1: artistProfile.pickupLine1,
          line2: artistProfile.pickupLine2 ?? null,
          city: artistProfile.pickupCity ?? "",
          state: artistProfile.pickupState ?? "",
          pincode: artistProfile.pickupPincode,
        }
      : null;
  if (!dropAddress) {
    throw new Error(`booking: no drop address for return on holding ${holdingId}`);
  }
  // Pickup is the aggregator's gallery (they're returning the piece).
  // Register them as a Shiprocket pickup warehouse if we haven't already.
  const pickupNickname = await ensurePickupNickname(
    db,
    "aggregator",
    holding.aggregatorId,
    aggUser,
    aggProfile,
  );

  // Stamp the Rule 55 return-leg challan BEFORE handing to Shiprocket.
  // Idempotent — a retried booking re-uses the same challan number.
  // If the holding has a `returnDropAddress` (standard path when the
  // artist asked for a return via Razorpay quote), use the artist-
  // return stamp which pulls that address as the consignee. Otherwise
  // fall back to the generic holding stamp (admin-initiated return).
  const returnChallan = holding.returnDropAddress
    ? await getOrCreateArtistReturnDeliveryChallan(db, {
        holdingId,
        consignor: consignorIdentityFromEnv(),
        transport: {
          mode: "Courier",
          transporterName: "Shiprocket",
          vehicleOrDocket: "AWB pending — assigned by courier on pickup",
        },
      })
    : await getOrCreateHoldingDeliveryChallan(db, {
        holdingId,
        leg: "return",
        consignor: consignorIdentityFromEnv(),
        transport: {
          mode: "Courier",
          transporterName: "Shiprocket",
          vehicleOrDocket: "AWB pending — assigned by courier on pickup",
        },
      });
  const returnChallanUrlStr = challanUrl(holdingId, "return");

  // E-way bill on the return leg. "Return of unsold" uses subSupplyType
  // 7 (For own use). Same gate as inbound — only above ₹50k.
  const returnEwbNo = returnChallan.consignor.stateCode && returnChallan.consignee.stateCode
    ? await maybeGenerateForHolding({
        db,
        service: ewayBillService,
        holdingId,
        leg: "return",
        input: {
          subject: { kind: "holding_return", holdingId },
          docType: "CHL",
          docNo: returnChallan.number,
          docDate: formatNicDate(returnChallan.challanDate.toDate()),
          totalValuePaise: holding.displayPricePaise,
          from: {
            gstin: returnChallan.consignor.gstin ?? "",
            tradeName: returnChallan.consignor.legalName,
            addressLine1: returnChallan.consignor.addressLine1,
            addressLine2: returnChallan.consignor.addressLine2,
            place: returnChallan.consignor.city,
            pincode: Number(returnChallan.consignor.pincode) || 0,
            stateCode: returnChallan.consignor.stateCode,
          },
          to: {
            gstin: returnChallan.consignee.gstin ?? "",
            tradeName: returnChallan.consignee.legalName,
            addressLine1: returnChallan.consignee.addressLine1,
            addressLine2: returnChallan.consignee.addressLine2,
            place: returnChallan.consignee.city,
            pincode: Number(returnChallan.consignee.pincode) || 0,
            stateCode: returnChallan.consignee.stateCode,
          },
          transportDistanceKm: 100,
          item: {
            description: artwork.title,
            hsnCode: "9701",
            gstRatePercent: 12,
          },
          initiatedBy: null,
        },
      })
    : null;

  // Keyed `return-<holdingId>` so the webhook controller can distinguish
  // it from the inbound and advance the return-specific state field on
  // the holding (handled in shiprocket.controller.ts).
  const booked = await bookShipment({
    orderReference: `return-${holdingId}`,
    pickupLocationNickname: pickupNickname,
    pickup: {
      name: aggProfile.companyName ?? aggUser?.name ?? "GalleryZone Aggregator",
      phone: aggUser?.phone ?? "0000000000",
      line1: aggProfile.pickupLine1,
      line2: aggProfile.pickupLine2,
      city: aggProfile.pickupCity ?? "",
      state: aggProfile.pickupState ?? "",
      pincode: aggProfile.pickupPincode,
    },
    dropoff: dropAddress,
    weightKg: artwork.physical?.weightKg ?? 2,
    artworkTitle: artwork.title,
    valueInr: Math.max(1, Math.round(holding.displayPricePaise / 100)),
    ...(returnChallanUrlStr ? { invoiceUrl: returnChallanUrlStr } : {}),
    ...(returnEwbNo ? { ewayBillNo: returnEwbNo } : {}),
  });

  await db.collection(Collections.aggregatorHoldings).doc(holdingId).set(
    {
      returnShiprocketStage: booked.stage,
      returnShiprocketShipmentId: booked.shiprocketShipmentId,
      returnShiprocketOrderId: booked.shiprocketOrderId,
      returnTrackingId: booked.trackingId,
      returnCarrier: booked.carrier,
      returnTrackedAt: Timestamp.now(),
    },
    { merge: true },
  );
}
