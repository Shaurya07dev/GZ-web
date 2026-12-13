// BH-24: what an event may carry to Sentry. sendDefaultPii: false is not
// enough: the SDK still attaches the request's headers (Authorization with the
// ID token, cookies, webhook signatures), query string and body to every error.

const KEPT_HEADERS = new Set(["host", "user-agent", "content-type", "content-length", "x-request-id"]);
/** Span attributes that copy the same things. */
const DROPPED_KEYS = /^(http\.request\.(header|body)|http\.query|url\.query)/;

const MASKS: Array<[RegExp, string]> = [
  [/\?[^\s"'#?]*=[^\s"'#]*/g, ""], // query strings, wherever a URL is quoted
  [/Bearer\s+[\w.~+/=-]+|eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]"],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)*\.[A-Za-z]{2,}/g, "[email]"],
  [/(?<![A-Za-z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9](?![A-Za-z0-9])/g, "[gstin]"],
  [/(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/g, "[pan]"],
  [/(?<![A-Za-z0-9])\d{4}[ -]?\d{4}[ -]?\d{4}(?![A-Za-z0-9])/g, "[aadhaar]"],
  [/(?<![A-Za-z0-9])(\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![A-Za-z0-9])/g, "[phone]"],
];

const mask = (text: string): string => MASKS.reduce((out, [pattern, label]) => out.replace(pattern, label), text);

/** Masks every string in place. */
function walk(value: unknown): unknown {
  if (typeof value === "string") return mask(value);
  if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    for (const key of Object.keys(node)) {
      if (key === "sdkProcessingMetadata") continue; // the SDK's own live objects; never sent
      if (DROPPED_KEYS.test(key)) delete node[key];
      else node[key] = walk(node[key]);
    }
  }
  return value;
}

/** For both beforeSend and beforeSendTransaction. */
export function scrubEvent<T extends object>(event: T): T {
  const { request, user } = event as { request?: Record<string, any>; user?: Record<string, unknown> };
  if (request) {
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    if (request.headers) {
      request.headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => KEPT_HEADERS.has(name.toLowerCase())));
    }
  }
  if (user) delete user.ip_address;
  walk(event);
  return event;
}
