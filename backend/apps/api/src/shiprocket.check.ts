import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Db } from "@galleryzone/db";
import {
  KNOWN_WEBHOOK_STATUSES,
  classifyWebhookStatus,
  shiprocketConfigFrom,
  stageFromWebhook,
  type WebhookPayload,
  type WebhookStatus,
} from "./shiprocket.ts";
import { shippingQuoteCacheKey, weightBandKg } from "./shipping-quote-cache.ts";
import {
  applyShiprocketWebhook,
  nextException,
  nextStage,
  orderNotificationKey,
  orderPathTo,
  webhookEventId,
  type CourierNotice,
  type OrderStatusNotice,
} from "./shiprocket-webhook.ts";

assert.equal(shiprocketConfigFrom({}), null, "empty configuration disables booking without creating demo tracking");

assert.throws(
  () => shiprocketConfigFrom({ SHIPROCKET_EMAIL: "ops@example.com" }),
  /must be set together/,
  "partial credentials must fail rather than create a stuck shipment",
);

const configured = shiprocketConfigFrom({
  SHIPROCKET_EMAIL: " ops@example.com ",
  SHIPROCKET_PASSWORD: "secret",
  SHIPROCKET_WEBHOOK_SECRET: "webhook-token",
  SHIPROCKET_BASE_URL: "https://courier.example/v1/",
  SHIPROCKET_PICKUP_LOCATION_NAME: " GalleryZone HQ ",
});
assert.deepEqual(configured, {
  email: "ops@example.com",
  password: "secret",
  webhookSecret: "webhook-token",
  baseUrl: "https://courier.example/v1",
  pickupLocationName: "GalleryZone HQ",
});

// --- Status mapping: the recorded fixture set covers every mapped status ------

interface Fixture {
  current_status: string;
  current_status_id: number | null;
  expect: WebhookStatus;
}
const fixtures = (JSON.parse(readFileSync(new URL("./shiprocket-webhooks.fixture.json", import.meta.url), "utf8")) as { payloads: Fixture[] }).payloads;
const normalise = (s: string) => s.trim().replace(/[\s-]+/g, "_").toUpperCase();
for (const f of fixtures) {
  assert.deepEqual(classifyWebhookStatus(f.current_status), f.expect, `"${f.current_status}" maps to ${JSON.stringify(f.expect)}`);
}
const covered = new Set(fixtures.map((f) => normalise(f.current_status)));
for (const key of KNOWN_WEBHOOK_STATUSES) assert.ok(covered.has(key), `fixture set misses mapped status ${key}`);

// Spellings Shiprocket and its couriers are seen sending, from PR #3.
const spellings: Array<[string, string]> = [
  ["AWB Assigned", "pickup"],
  ["AWB_ASSIGNED", "pickup"],
  ["PICKUP QUEUED", "pickup"],
  ["Pickup Scheduled", "pickup"],
  ["Out For Pickup", "pickup"],
  ["Picked Up", "in_transit"],
  ["SHIPPED", "in_transit"],
  ["In Transit", "in_transit"],
  ["Reached At Destination Hub", "in_transit"],
  ["Out For Delivery", "out_for_delivery"],
  ["OUT_FOR_DELIVERY", "out_for_delivery"],
  [" Delivered ", "delivered"],
];
for (const [status, stage] of spellings) {
  assert.equal(stageFromWebhook(status), stage, `"${status}" should map to ${stage}`);
}
for (const status of ["RTO INITIATED", "RTO Delivered", "NDR", "UNDELIVERED", "LOST", "DAMAGED", "CANCELED", "something new", "", "constructor", "__proto__"]) {
  assert.equal(stageFromWebhook(status), null, `"${status}" must not map to a stage`);
}
for (const status of ["something new", "", "constructor", "__proto__", "toString"]) {
  assert.equal(classifyWebhookStatus(status), null, `"${status}" is unknown`);
}

// --- Pure rules ----------------------------------------------------------------

assert.equal(nextStage("delivered", "pickup"), "delivered", "nothing rewinds a delivered shipment");
assert.equal(nextStage("in_transit", "pickup"), "in_transit", "no pickup after pickup");
assert.equal(nextStage("out_for_delivery", "in_transit"), "in_transit", "back at the hub after a failed attempt is not a rewind");
assert.equal(nextStage("pickup", null), "pickup", "an exception keeps the stage");
assert.equal(nextStage(undefined, "pickup"), "pickup");

assert.equal(nextException(null, { stage: null, exception: "ndr" }), "ndr");
assert.equal(nextException("ndr", { stage: "out_for_delivery", exception: null }), null, "the next normal scan clears an NDR");
assert.equal(nextException("rto", { stage: "in_transit", exception: null }), "rto", "RTO waits for an admin");
assert.equal(nextException("rto", { stage: "in_transit", exception: "delayed" }), "rto", "a delay doesn't hide an RTO");
assert.equal(nextException("rto", { stage: null, exception: "rto_delivered" }), "rto_delivered");
assert.equal(nextException("delayed", { stage: null, exception: null }), "delayed", "a cancelled scan changes nothing");

assert.deepEqual(orderPathTo("paid", "transit"), ["confirmed", "packed", "transit"]);
assert.deepEqual(orderPathTo("packed", "delivered"), ["transit", "delivered"]);
assert.deepEqual(orderPathTo("transit", "transit"), []);
assert.equal(orderPathTo("delivered", "transit"), null, "never rewinds");
assert.equal(orderPathTo("cancelled", "transit"), null, "a cancelled order isn't revived by a scan");
assert.equal(orderPathTo("pending", "transit"), null, "an unpaid order isn't moved by a scan");

assert.equal(webhookEventId("19041424751540", "18", "23 05 2023 11:43:52"), "sr_19041424751540_18_23-05-2023-11-43-52");
assert.equal(webhookEventId(null, null, null), "sr_noawb_nostatus_notime");
assert.ok(!webhookEventId("a/b", "1", "x/y").includes("/"), "a Firestore id has no slash");
assert.equal(orderNotificationKey("transit", "o1"), "order-transit/o1");

// --- Replaying the fixtures through the webhook, against an in-memory Firestore --

type Data = Record<string, unknown>;
class FakeDb {
  readonly docs = new Map<string, Data>();
  auto = 0;
  collection(path: string) {
    return {
      doc: (id?: string) => new Ref(this, `${path}/${id ?? `auto${++this.auto}`}`),
    };
  }
  async runTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return fn(new Tx(this));
  }
  under(prefix: string) {
    return [...this.docs].filter(([p]) => p.startsWith(prefix)).map(([, d]) => d);
  }
}
class Ref {
  readonly db: FakeDb;
  readonly path: string;
  constructor(db: FakeDb, path: string) {
    this.db = db;
    this.path = path;
  }
  async get() {
    const data = this.db.docs.get(this.path);
    return { exists: data !== undefined, data: () => (data === undefined ? undefined : { ...data }) };
  }
}
class Tx {
  private wrote = false;
  readonly db: FakeDb;
  constructor(db: FakeDb) {
    this.db = db;
  }
  async get(ref: Ref) {
    assert.ok(!this.wrote, "a Firestore transaction must finish its reads before its first write");
    return ref.get();
  }
  set(ref: Ref, data: Data, opts?: { merge?: boolean }) {
    this.wrote = true;
    this.db.docs.set(ref.path, opts?.merge ? { ...(this.db.docs.get(ref.path) ?? {}), ...data } : { ...data });
  }
}

const db = new FakeDb();
const notices: OrderStatusNotice[] = [];
const warnings: string[] = [];
const courier: CourierNotice[] = [];
const fixtureFor = (name: string) => {
  const f = fixtures.find((x) => x.current_status === name);
  assert.ok(f, `no fixture "${name}"`);
  return f;
};
let clock = 0;
/** A payload shaped like Shiprocket's sample; each call is a new scan unless `at` repeats one. */
const payload = (orderId: string, name: string, extra: Partial<WebhookPayload> & { at?: string } = {}): WebhookPayload => {
  const { at, ...rest } = extra;
  const f = fixtureFor(name);
  return {
    awb: 19041424751540 as unknown as string,
    courier_name: "Delhivery Surface",
    current_status: f.current_status,
    ...(f.current_status_id !== null ? { current_status_id: f.current_status_id } : {}),
    current_timestamp: at ?? `13 12 2026 10:${String(clock++).padStart(2, "0")}:00`,
    order_id: orderId,
    ...rest,
  };
};
/** The same scan with no AWB or courier name in it. */
const withoutTracking = (body: WebhookPayload): WebhookPayload => {
  const copy = { ...body };
  delete copy.awb;
  delete copy.courier_name;
  return copy;
};
const send = (body: WebhookPayload) =>
  applyShiprocketWebhook(db as unknown as Db, body, (n) => notices.push(n), { warn: (m) => warnings.push(m) }, (n) => courier.push(n));
const order = (id: string) => db.docs.get(`orders/${id}`)!;
const timeline = (id: string) =>
  db
    .under(`orders/${id}/statusEvents/`)
    .filter((e) => !e.courierEvent)
    .map((e) => e.status);

// 1. A marketplace order, booked at payment, from AWB to delivered.
db.docs.set("orders/o1", { status: "paid", customerId: "c1", artistId: "a1", artworkId: "w1", shiprocketStage: "pickup", shiprocketTrackingId: "19041424751540", shiprocketCarrier: "Delhivery Surface" });
const journey: WebhookPayload[] = [];
const step = async (name: string, extra: Partial<WebhookPayload> & { at?: string } = {}) => {
  const body = payload("order-o1", name, extra);
  journey.push(body);
  return send(body);
};
await step("AWB Assigned");
await step("Pickup Scheduled/Generated");
await step("Out For Pickup");
assert.equal(order("o1").status, "paid", "courier booking scans don't claim the piece is packed");
assert.equal(notices.length, 0, "and tell the buyer nothing");
await step("Picked Up");
assert.equal(order("o1").status, "transit");
assert.deepEqual(timeline("o1"), ["confirmed", "packed", "transit"], "every hop is on the timeline, in order");
await step("Shipped");
await step("IN TRANSIT");
await step("IN TRANSIT");
await step("Delayed");
assert.equal(order("o1").fulfilmentException, "delayed");
assert.equal(order("o1").status, "transit", "an exception never moves the status");
await step("REACHED AT DESTINATION HUB");
assert.equal(order("o1").fulfilmentException, null, "the next normal scan clears a delay");
await step("Out For Delivery");
await step("Undelivered");
assert.equal(order("o1").fulfilmentException, "ndr");
assert.equal(order("o1").shiprocketStage, "out_for_delivery", "NDR keeps the stage");
assert.equal(order("o1").status, "transit");
await step("Out For Delivery");
await step("Delivered");
assert.equal(order("o1").status, "delivered");
assert.equal(order("o1").fulfilmentException, null);
assert.equal(order("o1").shiprocketStatusId, "7", "current_status_id is stored");
assert.deepEqual(notices.map((n) => n.status), ["transit", "delivered"], "one notice per buyer-facing state");
assert.deepEqual(order("o1").notificationKeys, ["order-transit/o1", "order-delivered/o1"]);

const eventsBefore = db.under("orders/o1/statusEvents/").length;
for (const body of journey) assert.deepEqual(await send(body), { received: true, matched: true, duplicate: true }, `replayed "${body.current_status}" is a no-op`);
assert.equal(db.under("orders/o1/statusEvents/").length, eventsBefore, "a replay writes no events");
assert.equal(notices.length, 2, "a replay notifies nobody");
assert.deepEqual(
  courier.map((n) => (n.kind === "problem" ? n.problem : n.kind)),
  ["out_for_delivery", "ndr", "out_for_delivery"],
  "each time it goes out, and the failed attempt; a delay is not a problem, and a replay is silent",
);

await send(payload("order-o1", "PICKUP SCHEDULED"));
assert.equal(order("o1").shiprocketStage, "delivered", "a stale pickup scan doesn't rewind");
assert.equal(order("o1").status, "delivered");
await send(withoutTracking(payload("order-o1", "Delivered")));
assert.equal(order("o1").shiprocketTrackingId, "19041424751540", "a payload without awb keeps the tracking number");
assert.equal(order("o1").shiprocketCarrier, "Delhivery Surface", "and the courier");
assert.equal(notices.length, 2, "a second delivered scan is not a second notice");
assert.deepEqual(timeline("o1"), ["confirmed", "packed", "transit", "delivered"]);

// The booking API's name for the AWB still works.
db.docs.set("orders/o4", { status: "packed", customerId: "c1", artistId: null, artworkId: "w4" });
await send({ ...withoutTracking(payload("order-o4", "Picked Up")), awb_code: "AWB-OLD-NAME" });
assert.equal(order("o4").shiprocketTrackingId, "AWB-OLD-NAME");
assert.equal(order("o4").status, "transit");

// A reserved piece reaching the gallery is told once, however often the scan repeats.
db.docs.set("aggregatorHoldings/h9", { artworkId: "w9", receivedAt: null });
courier.length = 0;
await send(payload("holding-h9", "Delivered"));
await send(payload("holding-h9", "Delivered"));
assert.deepEqual(courier, [{ kind: "arrived", holdingId: "h9" }]);

// 2. Return to origin: the buyer was told "on its way" once; RTO is an exception, not a status.
db.docs.set("orders/o2", { status: "paid", customerId: "c2", artistId: "a2", artworkId: "w2" });
await send(payload("order-o2", "Picked Up"));
await send(payload("order-o2", "RTO Initiated"));
assert.equal(order("o2").fulfilmentException, "rto");
assert.equal(order("o2").status, "transit", "RTO never reads as delivered or rewinds");
await send(payload("order-o2", "IN TRANSIT"));
assert.equal(order("o2").fulfilmentException, "rto", "a stray transit scan doesn't clear an RTO");
await send(payload("order-o2", "RTO_IN_TRANSIT"));
await send(payload("order-o2", "RTO Delivered"));
assert.equal(order("o2").fulfilmentException, "rto_delivered");
assert.equal(order("o2").status, "transit");
assert.deepEqual(notices.filter((n) => n.orderId === "o2").map((n) => n.status), ["transit"]);

// 3. Cancelled and lost: the scan is recorded, the status isn't touched.
db.docs.set("orders/o3", { status: "cancelled", customerId: "c3", artistId: "a3", artworkId: "w3" });
await send(payload("order-o3", "Picked Up"));
assert.equal(order("o3").status, "cancelled", "a cancelled order doesn't become in transit");
assert.equal(order("o3").shiprocketStage, "in_transit", "but the courier's stage is kept for the admin");
await send(payload("order-o3", "Lost"));
assert.equal(order("o3").fulfilmentException, "lost");
await send(payload("order-o3", "CANCELED"));
assert.equal(order("o3").fulfilmentException, "lost", "a void shipment keeps the open case");
assert.equal(notices.filter((n) => n.orderId === "o3").length, 0);

// 4. Unknown statuses and orders write nothing.
const before = db.docs.size;
assert.deepEqual(await send({ ...payload("order-o1", "Delivered"), current_status: "something new" }), { received: true, matched: true, unmapped: true });
assert.deepEqual(await send(payload("order-nope", "Picked Up")), { received: true, matched: false });
assert.deepEqual(await send(payload("elsewhere-1", "Picked Up")), { received: true, matched: false });
assert.deepEqual(await send({ order_id: "order-o1" } as WebhookPayload), { received: true, matched: false });
assert.equal(db.docs.size, before, "nothing was written");
assert.ok(warnings.some((w) => w.includes("shiprocket.status.unmapped")), "an unknown status is logged");

// 5. The aggregator legs get the same guard.
db.docs.set("aggregatorHoldings/h1", { inboundShiprocketStage: "pickup", inboundTrackingId: "AWB-IN", inboundCarrier: "Bluedart" });
await send(withoutTracking(payload("holding-h1", "Picked Up")));
let h1 = db.docs.get("aggregatorHoldings/h1")!;
assert.equal(h1.inboundTrackingId, "AWB-IN", "inbound tracking isn't blanked");
assert.equal(h1.inboundCarrier, "Bluedart");
await send(payload("holding-h1", "Delivered"));
h1 = db.docs.get("aggregatorHoldings/h1")!;
const receivedAt = h1.receivedAt;
assert.ok(receivedAt, "first arrival starts the display window");
await send(payload("holding-h1", "Delivered"));
await send(payload("holding-h1", "PICKUP SCHEDULED"));
h1 = db.docs.get("aggregatorHoldings/h1")!;
assert.equal(h1.receivedAt, receivedAt, "a repeat doesn't push the window out");
assert.equal(h1.inboundShiprocketStage, "delivered", "inbound never rewinds");

await send(payload("return-h1", "Out For Delivery"));
await send(payload("return-h1", "AWB Assigned"));
await send(payload("return-h1", "Damaged"));
h1 = db.docs.get("aggregatorHoldings/h1")!;
assert.equal(h1.returnShiprocketStage, "out_for_delivery", "the return leg never rewinds");
assert.equal(h1.returnFulfilmentException, "damaged");
assert.equal(h1.inboundShiprocketStage, "delivered", "the return leg leaves the inbound record alone");

db.docs.set("aggregatorSales/s1", { shiprocketStage: "pickup", trackingId: "AWB-SALE", carrier: "Delhivery" });
await send(payload("sale-s1", "Delivered"));
await send(withoutTracking(payload("sale-s1", "IN TRANSIT")));
const s1 = db.docs.get("aggregatorSales/s1")!;
assert.equal(s1.shiprocketStage, "delivered", "the sale leg never rewinds");
assert.equal(s1.trackingId, "19041424751540");
assert.equal(s1.carrier, "Delhivery Surface");

// BH-18: quote cache bands follow ShipRocket's 0.5 kg steps.
assert.deepEqual([0, 0.2, 0.5, 0.51, 1, 2, 2.01].map(weightBandKg), [0.5, 0.5, 0.5, 1, 1, 2, 2.5]);
assert.equal(shippingQuoteCacheKey("400001", "560001", 1.2), "400001_560001_1.5");
assert.notEqual(shippingQuoteCacheKey("400001", "560001", 1), shippingQuoteCacheKey("560001", "400001", 1), "direction matters");
assert.ok(!shippingQuoteCacheKey("40/01", "560001", 1).includes("/"), "a typed pincode can't split the doc path");

// --- The client: one shared login, and no request without a timeout ------------
// A second copy of the module, loaded with credentials; fetch is faked.

process.env.SHIPROCKET_EMAIL = "check@example.test";
process.env.SHIPROCKET_PASSWORD = "check";
process.env.SHIPROCKET_WEBHOOK_SECRET = "check";
process.env.SHIPROCKET_BASE_URL = "https://shiprocket.invalid";
const live = (await import(new URL("./shiprocket.ts?live", import.meta.url).href)) as typeof import("./shiprocket.ts");

const timeouts = new Map<AbortSignal, number>();
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms: number) => {
  const signal = realTimeout(ms);
  timeouts.set(signal, ms);
  return signal;
};
const requests: Array<[string, number | undefined]> = [];
let loginStatus = 500;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  const path = new URL(url).pathname;
  requests.push([path, timeouts.get(init.signal!)]);
  if (path === "/auth/login") return new Response(JSON.stringify({ token: "t" }), { status: loginStatus });
  const body =
    path === "/courier/serviceability"
      ? { data: { available_courier_companies: [{ courier_company_id: 7, courier_name: "Delhivery Surface", rate: 120 }] } }
      : path === "/orders/create/adhoc"
        ? { order_id: 11, shipment_id: 22 }
        : {};
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;

const route = { pickupPincode: "400001", dropPincode: "560001", weightKg: 1, valueInr: 1000 };
const logins = () => requests.filter(([path]) => path === "/auth/login").length;
const eight = () => Array.from({ length: 8 }, () => live.getShippingRate(route));

const failed = await Promise.allSettled(eight());
assert.ok(failed.every((r) => r.status === "rejected"), "a failed login fails every waiter");
assert.equal(logins(), 1, "8 parallel quotes make one login");

loginStatus = 200;
await Promise.all(eight());
assert.equal(logins(), 2, "the failure isn't cached: the next call logs in again, once");

const party = { name: "A B", phone: "+919800000000", line1: "1 Street", city: "Mumbai", state: "Maharashtra", pincode: "400001" };
await live.bookShipment({ orderReference: "order-x", pickup: party, dropoff: party, weightKg: 1, artworkTitle: "T", valueInr: 1000 });
await live.registerPickupLocation({ nickname: "artist-x", name: "A", email: "a@example.test", phone: "+919800000000", addressLine1: "1 Street", city: "Mumbai", state: "Maharashtra", pincode: "400001" });
await live.pushEwayBillToShiprocket({ orderReference: "order-x", ewayBillNo: "123456789012" });

const expected: Record<string, number> = {
  "/auth/login": 10_000,
  "/courier/serviceability": 10_000,
  "/orders/create/adhoc": 20_000,
  "/courier/assign/awb": 20_000,
  "/courier/generate/pickup": 20_000,
  "/settings/company/addpickup": 20_000,
  "/orders/update": 20_000,
};
for (const [path, ms] of requests) assert.equal(ms, expected[path], `${path} has its timeout`);
assert.deepEqual([...new Set(requests.map(([path]) => path))].sort(), Object.keys(expected).sort(), "every endpoint was exercised");
AbortSignal.timeout = realTimeout;
console.log("shiprocket check passed");
