// A stand-in for ShipRocket in emulator tests: credentials for the client and a
// fetch that answers its endpoints. Call it before importing any API module,
// because shiprocket.ts reads its credentials when it loads.

const BASE = "https://shiprocket.invalid";

export interface FakeShiprocket {
  /** Every request the client made, as [path, JSON body]. */
  calls: Array<[string, Record<string, unknown> | null]>;
  /** How many times `path` was requested. */
  count(path: string): number;
  /** The response for a path, replacing the default. Cleared by reset(). */
  reply(path: string, status: number, body: unknown): void;
  reset(): void;
}

export function fakeShiprocket(): FakeShiprocket {
  process.env.SHIPROCKET_EMAIL = "test@example.test";
  process.env.SHIPROCKET_PASSWORD = "test";
  process.env.SHIPROCKET_WEBHOOK_SECRET = "test";
  process.env.SHIPROCKET_BASE_URL = BASE;

  let nextId = 0;
  const overrides = new Map<string, [number, unknown]>();
  const calls: FakeShiprocket["calls"] = [];

  const answer = (path: string): unknown => {
    if (path === "/auth/login") return { token: "test-token" };
    if (path === "/courier/serviceability") {
      return { data: { available_courier_companies: [{ courier_company_id: 7, courier_name: "Delhivery Surface", rate: 120, estimated_delivery_days: "4" }] } };
    }
    if (path === "/orders/create/adhoc") {
      nextId += 1;
      return { order_id: 9000 + nextId, shipment_id: 5000 + nextId };
    }
    if (path === "/courier/assign/awb") return { awb_assign_status: 1, response: { data: { awb_code: `AWB${5000 + nextId}`, courier_name: "Delhivery Surface" } } };
    if (path === "/courier/generate/pickup") return { pickup_status: 1, response: { pickup_scheduled_date: "2026-12-15 12:00:00" } };
    if (path === "/courier/generate/label") return { label_created: 1, label_url: `${BASE}/labels/${5000 + nextId}.pdf` };
    return {};
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    // Everything else (the emulator's reset endpoint) goes through.
    if (!url.startsWith(BASE)) return realFetch(input, init);
    const path = new URL(url).pathname;
    calls.push([path, typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null]);
    const [status, body] = overrides.get(path) ?? [200, answer(path)];
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;

  return {
    calls,
    count: (path) => calls.filter(([p]) => p === path).length,
    reply: (path, status, body) => void overrides.set(path, [status, body]),
    reset: () => {
      calls.length = 0;
      overrides.clear();
    },
  };
}
