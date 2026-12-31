// What a verified Shiprocket webhook does to our records. The controller
// checks the token and hands the body here; this file has no NestJS in it so
// shiprocket.check.ts can replay recorded payloads through it.
//
// Rules (fulfilment workflow doc §4.1, §4.2, §4.4):
//   - The stage never rewinds (no "pickup" after "in transit", nothing after
//     "delivered"), on every leg: holding-, sale-, return- and order-.
//   - Exceptions (NDR, RTO, lost, ...) go in their own field and never move
//     the main status.
//   - Tracking number and courier are only written when the payload has them,
//     so a payload without them can't blank out good tracking data.
//   - Order status changes go through orderStateMachine, one hop at a time.
//   - Courier events are written once to orders/{id}/statusEvents, keyed on
//     (AWB, status id, scan time), so a repeated webhook is a no-op.
//   - The buyer is notified once per order status, for good.

import { Timestamp } from "firebase-admin/firestore";
import { Collections, orderStatusEventsCol, type Db, type OrderDoc } from "@galleryzone/db";
import { orderStateMachine, type OrderStatus } from "@galleryzone/domain";
import {
  classifyWebhookStatus,
  courierWasRequested,
  type FulfilmentException,
  type ShiprocketStage,
  type WebhookPayload,
} from "./shiprocket.ts";

// --- Pure rules ------------------------------------------------------------

// Out for delivery and in transit share a rank: after a failed attempt the
// parcel goes back to the hub and comes out again.
const STAGE_RANK: Record<ShiprocketStage, number> = { pickup: 0, in_transit: 1, out_for_delivery: 1, delivered: 2 };

/** The stage after this event: the incoming one unless it would rewind. */
export function nextStage(current: ShiprocketStage | null | undefined, incoming: ShiprocketStage | null): ShiprocketStage | null {
  if (!incoming) return current ?? null;
  if (current && STAGE_RANK[incoming] < STAGE_RANK[current]) return current;
  return incoming;
}

// RTO, lost and damaged need an admin to resolve them; a later scan doesn't
// clear them. NDR, delay and pickup trouble clear on the next normal scan.
const STICKY: ReadonlySet<FulfilmentException> = new Set(["rto", "rto_delivered", "lost", "damaged"]);

export function nextException(
  current: FulfilmentException | null | undefined,
  incoming: { stage: ShiprocketStage | null; exception: FulfilmentException | null },
): FulfilmentException | null {
  const sticky = current && STICKY.has(current) ? current : null;
  if (incoming.exception) return STICKY.has(incoming.exception) ? incoming.exception : (sticky ?? incoming.exception);
  if (incoming.stage) return sticky;
  return current ?? null;
}

/** The order status a courier stage implies. Pickup implies none: "packed" is the artist's call. */
export function orderStatusForStage(stage: ShiprocketStage | null): OrderStatus | null {
  if (stage === "delivered") return "delivered";
  if (stage === "in_transit" || stage === "out_for_delivery") return "transit";
  return null;
}

const LADDER: readonly OrderStatus[] = ["paid", "confirmed", "packed", "transit", "delivered"];

/**
 * The hops from `from` to `to`, each checked by the order state machine, or
 * null when there is no forward path (a rewind, or a pending or cancelled
 * order). Walking the ladder matters while the courier is still booked at
 * payment time: the first scan finds the order at "paid", and a parcel the
 * courier has picked up was confirmed and packed.
 */
export function orderPathTo(from: OrderStatus, to: OrderStatus): OrderStatus[] | null {
  if (from === to) return [];
  const i = LADDER.indexOf(from);
  const j = LADDER.indexOf(to);
  if (i < 0 || j <= i) return null;
  const hops = LADDER.slice(i + 1, j + 1);
  let at = from;
  for (const hop of hops) {
    orderStateMachine.assertTransition(at, hop);
    at = hop;
  }
  return hops;
}

/** Firestore id for one courier event: (AWB, status id, scan time). */
export function webhookEventId(awb: string | null, statusId: string | null, scanAt: string | null): string {
  return `sr_${[awb ?? "noawb", statusId ?? "nostatus", scanAt ?? "notime"].join("_").replace(/[^A-Za-z0-9_-]+/g, "-")}`;
}

/** The permanent "buyer told about this state" key. */
export function orderNotificationKey(status: OrderStatus, orderId: string): string {
  return `order-${status}/${orderId}`;
}

const text = (v: unknown): string | null => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());

// --- Applying an event -------------------------------------------------------

export interface OrderStatusNotice {
  orderId: string;
  customerId: string;
  artistId: string | null;
  artworkId: string;
  status: OrderStatus;
}

/** What else a courier event means for people, beyond a new order status. */
export type CourierNotice =
  | { kind: "out_for_delivery"; orderId: string }
  | { kind: "arrived"; holdingId: string }
  | { kind: "problem"; reference: string; artworkId: string | null; problem: FulfilmentException; courierStatus: string };

/** A problem worth waking an admin for: a new one, and not just a late parcel. */
export function newProblem(before: FulfilmentException | null | undefined, after: FulfilmentException | null): FulfilmentException | null {
  return after && after !== before && after !== "delayed" ? after : null;
}

export type WebhookResult =
  | { received: true; matched: false }
  | { received: true; matched: true; unmapped: true }
  | { received: true; matched: true; duplicate: true }
  | { received: true; matched: true; leg: "inbound" | "outbound" | "return" | "order"; stage: ShiprocketStage | null; status?: OrderStatus | null };

type Leg = "inbound" | "outbound" | "return";

// Where each aggregator leg keeps its Shiprocket fields.
const LEG_FIELDS: Record<Leg, Record<"stage" | "trackingId" | "carrier" | "trackedAt" | "status" | "statusId" | "exception", string>> = {
  inbound: {
    stage: "inboundShiprocketStage",
    trackingId: "inboundTrackingId",
    carrier: "inboundCarrier",
    trackedAt: "inboundTrackedAt",
    status: "inboundShiprocketStatus",
    statusId: "inboundShiprocketStatusId",
    exception: "inboundFulfilmentException",
  },
  outbound: {
    stage: "shiprocketStage",
    trackingId: "trackingId",
    carrier: "carrier",
    trackedAt: "trackedAt",
    status: "shiprocketStatus",
    statusId: "shiprocketStatusId",
    exception: "fulfilmentException",
  },
  return: {
    stage: "returnShiprocketStage",
    trackingId: "returnTrackingId",
    carrier: "returnCarrier",
    trackedAt: "returnTrackedAt",
    status: "returnShiprocketStatus",
    statusId: "returnShiprocketStatusId",
    exception: "returnFulfilmentException",
  },
};

export interface WebhookLog {
  warn(message: string): void;
}

/**
 * Applies one verified webhook. `notify` runs after the write commits, at
 * most once per order status for the life of the order.
 */
export async function applyShiprocketWebhook(
  db: Db,
  body: WebhookPayload,
  notify: (notice: OrderStatusNotice) => void,
  log: WebhookLog,
  courier: (notice: CourierNotice) => void = () => undefined,
): Promise<WebhookResult> {
  const reference = text(body.order_id);
  const currentStatus = text(body.current_status);
  if (!reference || !currentStatus) return { received: true, matched: false };

  const classified = classifyWebhookStatus(currentStatus);
  if (!classified) {
    // Unknown status: write nothing on any leg. Logged so ops can add it.
    log.warn(JSON.stringify({ event: "shiprocket.status.unmapped", order_id: reference, current_status: currentStatus, current_status_id: body.current_status_id ?? null }));
    return { received: true, matched: true, unmapped: true };
  }

  const now = Timestamp.now();
  const awb = text(body.awb) ?? text(body.awb_code);
  const carrier = text(body.courier_name);
  const statusId = text(body.current_status_id);
  const event = {
    ...classified,
    awb,
    carrier,
    status: currentStatus,
    statusId,
    scanAt: text(body.current_timestamp),
  };

  const legFor: Array<[string, Leg, string]> = [
    ["holding-", "inbound", Collections.aggregatorHoldings],
    ["sale-", "outbound", Collections.aggregatorSales],
    ["return-", "return", Collections.aggregatorHoldings],
  ];
  for (const [prefix, leg, collection] of legFor) {
    if (!reference.startsWith(prefix)) continue;
    const ref = db.collection(collection).doc(reference.slice(prefix.length));
    const f = LEG_FIELDS[leg];
    const { stage, problem, artworkId, arrived } = await db.runTransaction(async (tx) => {
      const current = ((await tx.get(ref)).data() ?? {}) as Record<string, unknown>;
      const before = (current[f.stage] as ShiprocketStage | null | undefined) ?? null;
      const after = nextStage(before, event.stage);
      if (event.stage && after !== event.stage) {
        log.warn(`shiprocket webhook refused: ${reference} is at ${before}, won't rewind to ${event.stage}`);
      }
      const exception = nextException(current[f.exception] as FulfilmentException | null | undefined, event);
      const arrived = leg === "inbound" && after === "delivered" && !current.receivedAt;
      const patch: Record<string, unknown> = {
        [f.stage]: after,
        [f.trackedAt]: now,
        [f.status]: event.status,
        [f.statusId]: event.statusId,
        [f.exception]: exception,
        ...(event.awb ? { [f.trackingId]: event.awb } : {}),
        ...(event.carrier ? { [f.carrier]: event.carrier } : {}),
      };
      // Inbound only: on the FIRST arrival, stamp receivedAt and recompute
      // expiresAt = receivedAt + 30d so the display window starts from when
      // the aggregator physically received the piece, not from reservation
      // time. Client-flagged bug, audit 9.1. Only stamped while receivedAt is
      // null, so a repeated "delivered" webhook can't push the window out.
      // 30 is hardcoded because rates.aggregatorPlacementDays is the same
      // number and reading it here would need loadActiveRates plumbing.
      if (arrived) {
        patch.receivedAt = now;
        patch.expiresAt = Timestamp.fromMillis(now.toMillis() + 30 * 24 * 60 * 60 * 1000);
      }
      tx.set(ref, patch, { merge: true });
      return { stage: after, problem: newProblem(current[f.exception] as FulfilmentException | null | undefined, exception), artworkId: (current.artworkId as string | undefined) ?? null, arrived };
    });
    if (problem) courier({ kind: "problem", reference, artworkId, problem, courierStatus: currentStatus });
    if (arrived) courier({ kind: "arrived", holdingId: reference.slice(prefix.length) });
    return { received: true, matched: true, leg, stage };
  }

  if (reference.startsWith("order-")) {
    // Marketplace purchase (artist → buyer). Mirrors the tracking on the
    // Order doc and advances Order.status so the buyer's order page follows
    // the courier without an admin clicking anything.
    const orderId = reference.slice("order-".length);
    const orderRef = db.collection(Collections.orders).doc(orderId);
    const eventRef = db.collection(orderStatusEventsCol(orderId)).doc(webhookEventId(event.awb, event.statusId, event.scanAt));
    const outcome = await db.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      const seen = await tx.get(eventRef);
      if (seen.exists) return "duplicate" as const;
      const order = orderSnap.data() as OrderDoc | undefined;
      if (!order) return "missing" as const;

      const stage = nextStage(order.shiprocketStage, event.stage);
      if (event.stage && stage !== event.stage) {
        log.warn(`shiprocket webhook refused: order ${orderId} is at ${order.shiprocketStage}, won't rewind to ${event.stage}`);
      }
      const target = event.stage === stage ? orderStatusForStage(stage) : null;
      let hops: OrderStatus[] = [];
      if (target) {
        const path = orderPathTo(order.status, target);
        if (path) hops = path;
        else if (order.status !== target) log.warn(`shiprocket webhook: order ${orderId} is ${order.status}, not moving it to ${target}`);
      }
      const status = hops.at(-1) ?? order.status;
      const key = hops.length ? orderNotificationKey(status, orderId) : null;
      const notified = order.notificationKeys ?? [];
      const firstNotice = key !== null && !notified.includes(key);
      const exception = nextException(order.fulfilmentException, event);

      tx.set(
        orderRef,
        {
          shiprocketStage: stage,
          shiprocketTrackedAt: now,
          shiprocketStatus: event.status,
          shiprocketStatusId: event.statusId,
          fulfilmentException: exception,
          ...(event.awb ? { shiprocketTrackingId: event.awb } : {}),
          ...(event.carrier ? { shiprocketCarrier: event.carrier } : {}),
          // Booked from the ShipRocket dashboard: nothing left to retry. An
          // AWB alone doesn't say so; our own booking sends that scan too.
          ...((order.courierPending || order.bookingFailed) && courierWasRequested(currentStatus)
            ? { courierPending: false, bookingFailed: false }
            : {}),
          ...(hops.length ? { status } : {}),
          ...(firstNotice ? { notificationKeys: [...notified, key] } : {}),
        },
        { merge: true },
      );
      // The courier event itself, kept off the buyer's timeline (courierEvent).
      tx.set(eventRef, {
        status,
        changedAt: now,
        courierEvent: true,
        awb: event.awb,
        courierStatus: event.status,
        courierStatusId: event.statusId,
        scanAt: event.scanAt,
        fulfilmentException: exception,
      });
      // One timeline row per status hop, a millisecond apart so they sort.
      hops.forEach((hop, i) => {
        tx.set(db.collection(orderStatusEventsCol(orderId)).doc(), {
          status: hop,
          changedAt: Timestamp.fromMillis(now.toMillis() + i),
        });
      });
      const outToday = event.stage === "out_for_delivery" && stage === "out_for_delivery" && (order.shiprocketStage !== "out_for_delivery" || order.fulfilmentException === "ndr");
      return { stage, status, changed: hops.length > 0, firstNotice, order, outToday, problem: newProblem(order.fulfilmentException, exception) };
    });

    if (outcome === "duplicate") return { received: true, matched: true, duplicate: true };
    if (outcome === "missing") {
      log.warn(`shiprocket webhook: no order ${orderId}`);
      return { received: true, matched: false };
    }
    if (outcome.firstNotice) {
      notify({
        orderId,
        customerId: outcome.order.customerId,
        artistId: outcome.order.artistId ?? null,
        artworkId: outcome.order.artworkId,
        status: outcome.status,
      });
    }
    if (outcome.outToday) courier({ kind: "out_for_delivery", orderId });
    if (outcome.problem) courier({ kind: "problem", reference, artworkId: outcome.order.artworkId, problem: outcome.problem, courierStatus: currentStatus });
    return { received: true, matched: true, leg: "order", stage: outcome.stage, status: outcome.changed ? outcome.status : null };
  }

  log.warn(`shiprocket webhook: unknown order_id prefix: ${reference}`);
  return { received: true, matched: false };
}
