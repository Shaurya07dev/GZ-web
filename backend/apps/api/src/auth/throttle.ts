// Who a rate limit counts against (BH-23).
//
// A gallery's Wi-Fi, or a mobile carrier's NAT, puts hundreds of people
// behind one address. So a signed-in request is counted per account, and a
// public one per address, with a ceiling loose enough for a queue at an event.
// What actually stops OTP abuse is the per-phone / per-email cap in db/otp.ts.
//
// Counts are in memory: with more than one instance, each counts on its own.

import { Reflector } from "@nestjs/core";
import type { ExecutionContext } from "@nestjs/common";
import { verifyIdToken } from "@galleryzone/db";
import { PUBLIC_KEY } from "./roles.decorator.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const IP_PER_HOUR = 200;

type Req = Record<string, any>;

export const clientIp = (req: Req): string => req.ip;

/** Public sign-up and OTP routes: per address. */
export const PUBLIC_SIGNUP_LIMIT = {
  burst: { limit: 30, ttl: MINUTE_MS },
  sustained: { limit: IP_PER_HOUR, ttl: HOUR_MS },
};

/**
 * For a signed-in route where each call costs money (WhatsApp, Cashfree):
 * `perHour` per account, and still a ceiling per address so that opening more
 * accounts does not buy more calls.
 */
export const billedLimit = (perHour: number) => ({
  burst: { limit: IP_PER_HOUR, ttl: HOUR_MS, getTracker: clientIp },
  sustained: { limit: perHour, ttl: HOUR_MS },
});

const reflector = new Reflector();

/**
 * The default tracker: the account on a signed-in route, the address
 * otherwise. The token is verified, so an invented one buys no fresh bucket.
 * The throttler runs before RolesGuard, which is why it can't use req.authUser.
 */
export function accountTracker(verify: (token: string) => Promise<{ uid: string }> = verifyIdToken) {
  return (req: Req, context: ExecutionContext): string | Promise<string> => {
    if (reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [context.getHandler(), context.getClass()])) return req.ip;
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return req.ip;
    // Asked once per throttler; the signature only needs checking once per request.
    return (req.gzTracker ??= verify(header.slice("Bearer ".length)).then(
      (user) => `uid:${user.uid}`,
      () => req.ip,
    ));
  };
}
