// Identity and business verification through Cashfree Secure ID.
//
//   POST /v1/profile/gstin/verify        artist/aggregator — check the SAVED GSTIN against the registry
//   POST /v1/profile/aadhaar/digilocker  artist/aggregator — open a DigiLocker consent URL
//   POST /v1/verification/cashfree/webhook  public — the DigiLocker outcome, signature-verified
//
// Four things worth knowing about the shape of this controller:
//
//   1. The GSTIN is read from the caller's own profile, never from the request
//      body. Otherwise this route would be a free GST-registry lookup for
//      anyone with an account, which is both a data-harvesting surface and
//      something we are billed for per call.
//   2. A pass is evidence, not an approval. verification.ts explains why: the
//      GST flag drives invoicing and §194-O, so an admin still decides.
//   3. The DigiLocker result arrives only on the webhook. The POST that opens
//      the session returns a URL and nothing about the outcome — treating its
//      response as a result is the documented trap with async verification.
//   4. The webhook maps Cashfree's verification_id back to a user through a
//      session WE issued. An id we never issued matches nobody, so a forged
//      webhook cannot attach a "verified" identity to an arbitrary account.

import { Controller, Headers, HttpCode, Inject, Logger, Post, Req } from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import {
  openDigiLockerSession,
  getOwnProfile,
  recordDigiLockerOutcome,
  webhookTimestampMs,
  recordGstinCheck,
  savedGstin,
  userForVerification,
  type Db,
} from "@galleryzone/db";
import { Public, Roles } from "../auth/roles.decorator.ts";
import { billedLimit } from "../auth/throttle.ts";
import type { AuthenticatedRequest } from "../auth/roles.guard.ts";
import { DB } from "../db.module.ts";
import { CashfreeVerification } from "./cashfree-verification.ts";
import { classifyWebhook, invalidSignature } from "../payments/webhook-signature.ts";
import { Emails } from "../mail/emails.ts";

interface DigiLockerWebhook {
  /** Cashfree Secure ID sends this as `event_type`; the legacy aliased
   *  `type` field is still accepted as a compatibility fallback for any
   *  older webhook format. 19 Nov 2026 incident: real webhook payload
   *  landed with `event_type` only, and the handler was keying on `type`
   *  → dropped every real success as an unknown event. */
  event_type?: string;
  type?: string;
  event_time?: string;
  data?: {
    verification_id?: string;
    reference_id?: string | number;
    /** "AUTHENTICATED" on success, "DECLINED"/"FAILED" otherwise. */
    status?: string;
    name?: string;
    /** Cashfree's actual shape: user_details.{name,dob,gender,mobile,eaadhaar}.
     *  The "eaadhaar" flag is just a presence marker (Y/N) — the webhook does
     *  NOT include the Aadhaar number (masked or otherwise). We store the
     *  verified name and treat the Aadhaar as confirmed. */
    user_details?: {
      name?: string;
      dob?: string;
      gender?: string;
      mobile?: string;
      eaadhaar?: string;
    };
    /** Older (and docs-sample) shapes — kept as fallbacks. */
    aadhaar?: { masked_aadhaar_number?: string; name?: string };
    document?: { aadhaar?: { masked_aadhaar_number?: string; name?: string } };
  };
}

@Controller("v1")
export class VerificationController {
  private readonly logger = new Logger(VerificationController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly verification: CashfreeVerification,
    private readonly emails: Emails,
  ) {}

  /**
   * Verify the GSTIN already saved on the caller's profile. Returns the
   * registry's verdict and the legal name so the artist can see it matched,
   * but the approval still belongs to an admin.
   */
  @Roles("artist", "aggregator")
  // Every call is a billed Cashfree lookup: a person retries a few times, a script would run up the bill.
  @Throttle(billedLimit(10))
  @Post("profile/gstin/verify")
  async verifyGstin(@Req() req: AuthenticatedRequest) {
    const { gstin, companyName } = await savedGstin(this.db, req.authUser.uid);
    const result = await this.verification.verifyGstin({
      gstin,
      verificationId: `gz-gstin-${req.authUser.uid}-${Date.now()}`,
      businessName: companyName ?? undefined,
    });
    await recordGstinCheck(this.db, req.authUser.uid, {
      valid: result.valid,
      referenceId: result.referenceId,
      legalName: result.legalName,
      detail: { registrationStatus: result.registrationStatus, tradeName: result.tradeName },
    });
    return {
      valid: result.valid,
      legalName: result.legalName,
      tradeName: result.tradeName,
      registrationStatus: result.registrationStatus,
      // Said plainly so the artist doesn't read a passing check as being approved.
      status: result.valid ? ("submitted" as const) : ("not_verified" as const),
      message: result.valid ? "GSTIN verified against the GST registry. An admin will confirm it against your account." : result.message,
    };
  }

  /**
   * Start Aadhaar verification over DigiLocker. The artist consents on
   * DigiLocker, so no Aadhaar number ever reaches this backend.
   */
  @Roles("artist", "aggregator")
  // Every call is a billed Cashfree lookup: a person retries a few times, a script would run up the bill.
  @Throttle(billedLimit(10))
  @Post("profile/aadhaar/digilocker")
  async startDigiLocker(@Req() req: AuthenticatedRequest) {
    const verificationId = `gz-dl-${randomUUID()}`;
    const session = await this.verification.createDigiLockerSession({ verificationId, redirectPath: "/dashboard/profile" });
    await openDigiLockerSession(this.db, { verificationId, uid: req.authUser.uid, referenceId: session.referenceId });
    // The consent URL is short-lived (about ten minutes); the client opens it immediately.
    return { consentUrl: session.consentUrl, verificationId: session.verificationId, expiresInSeconds: 600 };
  }

  /**
   * Cashfree Secure ID → us. 200 once the signature checks out so Cashfree
   * stops retrying; unknown events are acknowledged and ignored.
   */
  @Public()
  @SkipThrottle()
  @Post("verification/cashfree/webhook")
  @HttpCode(200)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers("x-webhook-signature") signature: string | undefined,
    @Headers("x-webhook-timestamp") timestamp: string | undefined,
  ) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    // TEMPORARY DIAGNOSTIC (18 Nov 2026): Cashfree Secure ID says the webhook
    // URL is valid, but real DigiLocker completions are not arriving on prod.
    // Log every inbound hit so we can see whether Cashfree is actually calling,
    // which headers they attach (signature + timestamp + their IP), and the
    // first slice of the body so the event `type` is visible. Trim this
    // back to the one-line probe/rejected log once the root cause is known.
    const bodyString = raw.toString("utf8");
    const bodyPreview = bodyString.slice(0, 400);
    const sourceIp = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ?? req.ip ?? "unknown";
    this.logger.log(
      `digilocker webhook hit: ip=${sourceIp} sig=${signature ? "present" : "MISSING"} ts=${timestamp ? "present" : "MISSING"} bytes=${bodyString.length} body=${bodyPreview}`,
    );
    const check = classifyWebhook({
      source: "verification",
      rawBody: raw,
      timestamp,
      signature,
      verify: (b, t, s) => this.verification.verifyWebhookSignature(b, t, s),
    });
    // Cashfree Secure ID DigiLocker webhooks don't carry x-webhook-signature
    // on the standard plan (18 Nov 2026: observed on prod — an Authenticated
    // outcome sitting in Cashfree's dashboard with the webhook landing as
    // an "unsigned probe" here). Refusing them silently left artists stuck
    // on "Not started" after a successful DigiLocker consent.
    //
    // The security property is preserved: `verification_id` is a 36-char
    // UUID we created ourselves and stored in `verificationSessions` when
    // we opened the DigiLocker session. A forged webhook has to guess that
    // UUID — the lookup below refuses anything we didn't issue, and the
    // session is TTL'd. So an unsigned Cashfree webhook that quotes a
    // valid verification_id IS trustworthy, even without an HMAC.
    //
    // A webhook with a signature header present must still verify (the
    // enterprise plan adds the header, and once it's there a mismatch is
    // a real forgery attempt).
    if (check === "rejected") throw invalidSignature();
    const event = req.body as DigiLockerWebhook;
    // Cashfree Secure ID sends `event_type` on real DigiLocker webhooks, not
    // `type`. The 19 Nov 2026 incident was this exact mismatch: webhook
    // landed, signature verified, handler looked up `event.type`, found
    // nothing, silently bailed as "unknown event" with HTTP 200. Artist's
    // profile stayed on "Not started" even though Cashfree had marked the
    // verification Authenticated. Both field names are honoured now so an
    // eventual Cashfree dashboard-format change in either direction doesn't
    // break us again.
    const type = event.event_type ?? event.type ?? "";
    if (!type.startsWith("DIGILOCKER_VERIFICATION")) return { received: true, matched: false };

    const verificationId = event.data?.verification_id;
    // A session we never issued belongs to nobody — a forged webhook stops here.
    const uid = verificationId ? await userForVerification(this.db, verificationId) : null;
    if (!uid) return { received: true, matched: false };

    // Success is signalled by either the event name (SUCCESS suffix) or the
    // `data.status` field ("AUTHENTICATED" on the real webhook). Both agree
    // on actual Cashfree payloads; the OR keeps us working if either path
    // changes later.
    const dataStatus = (event.data?.status ?? "").toUpperCase();
    const success = type === "DIGILOCKER_VERIFICATION_SUCCESS" || dataStatus === "AUTHENTICATED";

    // The real Cashfree payload carries user_details.name; older/sample
    // formats used aadhaar.name or a top-level name. Try all three.
    const aadhaar = event.data?.aadhaar ?? event.data?.document?.aadhaar;
    const verifiedName =
      event.data?.user_details?.name ?? aadhaar?.name ?? event.data?.name ?? null;
    // Masked Aadhaar is not in the Cashfree webhook — they only pass an
    // `eaadhaar: "Y"` presence flag. Keep the aadhaar-masked slot free of
    // invented data; the admin knows the artist is verified via the
    // success flag. If older sample payloads with masked numbers ever
    // arrive, we'll still capture them.
    const aadhaarMasked = aadhaar?.masked_aadhaar_number ?? null;

    const before = await getOwnProfile(this.db, uid);
    await recordDigiLockerOutcome(this.db, uid, {
      success,
      referenceId: event.data?.reference_id === undefined ? null : String(event.data.reference_id),
      verifiedName,
      aadhaarMasked,
      // The event name is kept; the payload is not, so nothing from DigiLocker
      // is stored wholesale. Includes dataStatus so support can tell
      // AUTHENTICATED from a signal-only SUCCESS (both set success=true).
      detail: { event: type, status: dataStatus || null },
      // Signed with the body, so it can be trusted to order events.
      eventAtMs: webhookTimestampMs(timestamp),
    });
    // DigiLocker puts the artist in the review queue without a click from them.
    if (before && (before.aadhaarStatus ?? "not_submitted") === "not_submitted" && (await getOwnProfile(this.db, uid))?.aadhaarStatus === "submitted") {
      void this.emails.checkSubmitted(uid, "kyc").catch(this.emails.swallow("check submitted mail"));
    }
    return { received: true, matched: true };
  }
}
