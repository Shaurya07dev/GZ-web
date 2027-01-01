import { Controller, Get, Inject, Logger, ServiceUnavailableException } from "@nestjs/common";
import { pingDb, type Db } from "@galleryzone/db";
import { Public, Roles } from "./auth/roles.decorator.ts";
import { Emails } from "./mail/emails.ts";
import type { AppEnv } from "@galleryzone/config";
import { DB, ENV } from "./db.module.ts";

const READY_TIMEOUT_MS = 2_000;

// Two probes. /v1/health is liveness: the process answers. /v1/health/ready
// is readiness: it can also reach Firestore. Railway's healthcheck
// (railway.json) uses /ready, so a deploy that cannot reach the database
// never takes over from the running one.
@Controller("v1/health")
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly emails: Emails,
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Public()
  @Get()
  check(): { status: "ok"; timestamp: string; commit: string } {
    // Railway injects RAILWAY_GIT_COMMIT_SHA on every deploy. Exposing
    // it in /v1/health means "is the latest commit actually live?" is
    // a one-liner curl instead of guessing from log timestamps. Falls
    // back to "unknown" in dev where the var doesn't exist.
    return {
      status: "ok",
      timestamp: new Date().toISOString(),
      commit: (process.env.RAILWAY_GIT_COMMIT_SHA ?? "unknown").slice(0, 7),
    };
  }

  @Public()
  @Get("ready")
  async ready(): Promise<{ status: "ok"; timestamp: string }> {
    try {
      await pingDb(this.db, READY_TIMEOUT_MS);
    } catch (error) {
      this.logger.error(`readiness probe failed: ${String(error)}`);
      throw new ServiceUnavailableException("Not ready");
    }
    return { status: "ok", timestamp: new Date().toISOString() };
  }

  /**
   * Admin-only config-readiness probe. No secrets leaked — just booleans
   * and actionable hints. Used by the operator to debug "my client isn't
   * getting the OTP email" / "Razorpay isn't opening". Was public before
   * 14 Nov 2026; pre-launch audit I3 flagged that the booleans
   * (paymentsMode, smsConfigured, publicSiteUrl, …) give an attacker a
   * free reconnaissance surface for little operator benefit — ops can
   * easily sign in as admin to debug.
   */
  @Roles("admin")
  @Get("config")
  config(): Record<string, unknown> {
    return {
      emailDeliveryReady: this.emails.canDeliverExternally,
      emailSetupHint: this.emails.setupHint,
      paymentsMode: this.env.paymentsMode,
      paymentsConfigured: Boolean(this.env.razorpayKeyId && this.env.razorpayKeySecret),
      whatsappConfigured: this.env.whatsapp !== null,
      adminSeedConfigured: this.env.adminSeed !== null,
      otpSecretConfigured: Boolean(process.env.OTP_SECRET && process.env.OTP_SECRET.length >= 32),
      publicSiteUrl: process.env.PUBLIC_SITE_URL || null,
      timestamp: new Date().toISOString(),
    };
  }
}
