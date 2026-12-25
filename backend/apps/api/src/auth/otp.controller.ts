// OTP endpoints — email (sign-up verification + password reset) and phone
// (post-sign-up verification). All six-digit codes; the code itself only
// ever leaves the server in the delivered mail/SMS.
//
// Owner directive 3 Nov 2026:
//   - Sign-up: user creates account with password → we send an email OTP;
//     after verify, we ask for a phone number and send an SMS OTP.
//   - Google sign-up: email already verified by Google; only phone step runs.
//   - Password reset: /forgot-password → email OTP → /reset-password with
//     code + new password.
//
// Rate limiting: per endpoint + per identifier. db/otp.ts already caps 5
// send attempts per hour per identifier; the controller also applies a loose
// per-address ceiling via @Throttle to stop an attacker from cycling emails
// from one host (auth/throttle.ts).

import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import {
  issueOtp,
  markEmailVerified,
  markPhoneVerified,
  optInOnVerify,
  setPassword,
  userRecordByEmail,
  verifyOtp,
  OtpError,
  AuthError,
  type Db,
} from "@galleryzone/db";
import { DB } from "../db.module.ts";
import { Emails } from "../mail/emails.ts";
import { WhatsAppSendError, WhatsAppSender } from "../sms/whatsapp.ts";
import { Public, Roles } from "./roles.decorator.ts";
import { billedLimit, PUBLIC_SIGNUP_LIMIT } from "./throttle.ts";
import type { AuthenticatedRequest } from "./roles.guard.ts";
import { ZodValidationPipe } from "../zod-validation.pipe.ts";

const emailOtpSendSchema = z
  .object({
    email: z.string().email().transform((s) => s.trim().toLowerCase()),
    purpose: z.enum(["signup", "password_reset"]),
  })
  .strict();
type EmailOtpSendBody = z.infer<typeof emailOtpSendSchema>;

const emailOtpVerifySchema = z
  .object({
    email: z.string().email().transform((s) => s.trim().toLowerCase()),
    code: z.string().regex(/^\d{6}$/, "6-digit code"),
    purpose: z.enum(["signup", "password_reset"]),
  })
  .strict();
type EmailOtpVerifyBody = z.infer<typeof emailOtpVerifySchema>;

const phoneOtpSendSchema = z
  .object({
    phone: z.string().regex(/^(\+?91)?[6-9]\d{9}$/, "10-digit Indian mobile"),
  })
  .strict();
type PhoneOtpSendBody = z.infer<typeof phoneOtpSendSchema>;

const phoneOtpVerifySchema = z
  .object({
    phone: z.string().regex(/^(\+?91)?[6-9]\d{9}$/, "10-digit Indian mobile"),
    code: z.string().regex(/^\d{6}$/, "6-digit code"),
  })
  .strict();
type PhoneOtpVerifyBody = z.infer<typeof phoneOtpVerifySchema>;

const resetPasswordSchema = z
  .object({
    email: z.string().email().transform((s) => s.trim().toLowerCase()),
    code: z.string().regex(/^\d{6}$/, "6-digit code"),
    password: z
      .string()
      .min(8)
      .regex(/[A-Za-z]/, "needs a letter")
      .regex(/\d/, "needs a number"),
  })
  .strict();
type ResetPasswordBody = z.infer<typeof resetPasswordSchema>;

function problem(status: number, title: string, code: string) {
  return { type: "about:blank", title, status, code };
}

@Controller("v1/auth")
export class OtpController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
    private readonly whatsapp: WhatsAppSender,
  ) {}

  /**
   * Issues an email OTP. For sign-up: refuses only if the email already
   * has a VERIFIED account (the registration flow creates the Firebase
   * user unverified, then calls this endpoint — so "account exists but
   * not verified yet" is exactly the state we want to send OTPs to).
   * For password-reset: refuses silently with 202 if there's no account
   * (same shape as a successful send) so the response never reveals
   * whether an address is registered.
   */
  @Public()
  @Throttle(PUBLIC_SIGNUP_LIMIT)
  @Post("email-otp/send")
  @HttpCode(202)
  async sendEmailOtp(@Body(new ZodValidationPipe(emailOtpSendSchema)) body: EmailOtpSendBody) {
    // If the Mailer cannot reach a stranger (RESEND_API_KEY missing OR
    // EMAIL_FROM still pointing at Resend's sandbox) we would silently
    // issue codes that never arrive. Fail loud with an actionable
    // message so the operator sees the config issue instead of the
    // customer sitting on a "verify your email" screen forever.
    const hint = this.emails.setupHint;
    if (hint) {
      throw new ServiceUnavailableException(
        problem(
          503,
          `Email service is not fully configured on the backend: ${hint}`,
          "email_not_configured",
        ),
      );
    }
    const record = await userRecordByEmail(body.email);
    if (body.purpose === "signup" && record?.emailVerified) {
      // Silent accept — same shape as success — so the response does not
      // reveal whether an account exists for this email. Pre-launch audit
      // 14 Nov 2026: at 20 sends/hour this was a usable email-enumeration
      // oracle (an attacker could iterate a list of emails and see which
      // ones returned 409 vs 202). The buyer can discover the existing
      // account on the sign-in screen when their OTP never arrives; the
      // existing account owner receives no spurious email because we skip
      // the issue+send below.
      return { accepted: true };
    }
    if (body.purpose === "password_reset" && !record) {
      // Silent accept — same shape as success.
      return { accepted: true };
    }
    try {
      const { code } = await issueOtp({
        db: this.db,
        channel: "email",
        identifier: body.email,
        purpose: body.purpose === "signup" ? "signup_email" : "password_reset",
        uid: record?.uid ?? null,
      });
      if (body.purpose === "signup") {
        await this.emails.signupEmailOtp(body.email, null, code);
      } else {
        await this.emails.passwordResetOtp(body.email, record?.displayName ?? null, code);
      }
    } catch (error) {
      if (error instanceof OtpError) {
        throw new BadRequestException(problem(400, error.message, "otp_rate_limited"));
      }
      throw error;
    }
    return { accepted: true };
  }

  /**
   * Verifies an email OTP. For sign-up: marks the email verified on the just-
   * created account. For password_reset: returns a short-lived token the
   * `/reset-password` endpoint uses to apply the new password — but we
   * actually bake the OTP code INTO reset-password so this endpoint is only
   * used for the sign-up flow.
   */
  @Public()
  @Throttle(PUBLIC_SIGNUP_LIMIT)
  @Post("email-otp/verify")
  @HttpCode(200)
  async verifyEmailOtp(@Body(new ZodValidationPipe(emailOtpVerifySchema)) body: EmailOtpVerifyBody) {
    try {
      const { uid } = await verifyOtp({
        db: this.db,
        channel: "email",
        identifier: body.email,
        code: body.code,
        expectedPurpose: body.purpose === "signup" ? "signup_email" : "password_reset",
      });
      if (body.purpose === "signup") {
        // Look up the uid now (sign-up OTP is issued before account exists in
        // the common flow; by verify time registerUser has run).
        const record = await userRecordByEmail(body.email);
        if (!record) {
          throw new BadRequestException(problem(400, "No account to verify. Finish sign-up first.", "no_account"));
        }
        await markEmailVerified(this.db, record.uid);
        return { verified: true, uid: record.uid };
      }
      return { verified: true, uid };
    } catch (error) {
      if (error instanceof OtpError) {
        throw new BadRequestException(problem(400, error.message, "otp_invalid"));
      }
      throw error;
    }
  }

  /**
   * Issues a phone OTP for the signed-in user. Called after email is
   * verified; the UI collects the phone number and posts it here.
   *
   * Response:
   *   { accepted: true }                             — WhatsApp sent
   *   { accepted: false, deferred: true, reason }   — WhatsApp failed;
   *                                                   client renders a
   *                                                   "verify later from
   *                                                   profile" affordance
   *                                                   and lets signup
   *                                                   complete.
   *   503 { code: "otp_channel_unavailable" }       — WhatsApp env not
   *                                                   configured server-
   *                                                   side (ops issue).
   *   400 { code: "otp_rate_limited" }              — our own per-user
   *                                                   OTP-issue throttle.
   */
  @Roles("customer", "artist", "aggregator", "admin")
  @Throttle(billedLimit(10))
  @Post("phone-otp/send")
  @HttpCode(202)
  async sendPhoneOtp(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(phoneOtpSendSchema)) body: PhoneOtpSendBody,
  ) {
    // WhatsApp-only channel per 21 Nov 2026 client call. If the server
    // isn't configured at all, that's a real misconfiguration — 503.
    if (!this.whatsapp.enabled) {
      throw new ServiceUnavailableException(
        problem(
          503,
          "WhatsApp OTP is not configured on this server. Please contact support.",
          "otp_channel_unavailable",
        ),
      );
    }
    const normalised = body.phone.replace(/\D/g, "").slice(-10);
    try {
      const { code } = await issueOtp({
        db: this.db,
        channel: "phone",
        identifier: `+91${normalised}`,
        purpose: "signup_phone",
        uid: req.authUser.uid,
      });
      try {
        await this.whatsapp.send({ phone: normalised, code });
      } catch (err) {
        // WhatsApp send failed — soft-fail. Don't block signup. The
        // response tells the client to show a "verify later from your
        // profile" affordance; the user can finish signup now and come
        // back to the Profile → Phone section to retry.
        const kind = err instanceof WhatsAppSendError ? err.code : "upstream_error";
        // eslint-disable-next-line no-console -- Nest logger needs a class context; stdout JSON is fine at the function-call level.
        console.warn(
          JSON.stringify({ event: "otp.phone.deferred", reason: kind }),
        );
        return {
          accepted: false,
          deferred: true,
          reason:
            "Phone verification is temporarily unavailable. You can continue signing up and verify your number later from your profile.",
        };
      }
    } catch (error) {
      if (error instanceof OtpError) {
        throw new BadRequestException(problem(400, error.message, "otp_rate_limited"));
      }
      throw error;
    }
    return { accepted: true };
  }

  /**
   * Verifies a phone OTP and stores the number on the user. The OTP's `uid`
   * must match the caller — defence in depth beyond the auth guard.
   */
  @Roles("customer", "artist", "aggregator", "admin")
  @Throttle({ burst: { limit: 5, ttl: 60_000 }, sustained: { limit: 30, ttl: 3_600_000 } })
  @Post("phone-otp/verify")
  @HttpCode(200)
  async verifyPhoneOtp(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(phoneOtpVerifySchema)) body: PhoneOtpVerifyBody,
  ) {
    const normalised = body.phone.replace(/\D/g, "").slice(-10);
    try {
      const { uid } = await verifyOtp({
        db: this.db,
        channel: "phone",
        identifier: `+91${normalised}`,
        code: body.code,
        expectedPurpose: "signup_phone",
      });
      if (uid && uid !== req.authUser.uid) {
        // OTP was issued for a different account — refuse.
        throw new UnauthorizedException(problem(401, "That code was issued for a different account.", "wrong_account"));
      }
      await markPhoneVerified(this.db, req.authUser.uid, normalised);
      const { uid: me } = req.authUser;
      void optInOnVerify(this.db, me)
        .then(() => this.emails.phoneConfirmed(me))
        .catch(this.emails.swallow("phone confirmed mail"));
    } catch (error) {
      if (error instanceof OtpError) {
        throw new BadRequestException(problem(400, error.message, "otp_invalid"));
      }
      if (error instanceof AuthError) {
        throw new BadRequestException(problem(400, error.message, "invalid_phone"));
      }
      throw error;
    }
    return { verified: true };
  }

  /**
   * Applies a new password after verifying the password-reset OTP. One shot:
   * the OTP is consumed and the password is set in a single request, so a
   * leaked verify response doesn't give the attacker a token to replay.
   */
  @Public()
  @Throttle(PUBLIC_SIGNUP_LIMIT)
  @Post("reset-password")
  @HttpCode(200)
  async resetPassword(@Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordBody) {
    try {
      const { uid } = await verifyOtp({
        db: this.db,
        channel: "email",
        identifier: body.email,
        code: body.code,
        expectedPurpose: "password_reset",
      });
      if (!uid) {
        throw new BadRequestException(problem(400, "No account found for this email.", "no_account"));
      }
      await setPassword(uid, body.password);
      void this.emails.passwordChanged(uid).catch(this.emails.swallow("password changed mail"));
    } catch (error) {
      if (error instanceof OtpError) {
        throw new BadRequestException(problem(400, error.message, "otp_invalid"));
      }
      if (error instanceof AuthError) {
        throw new BadRequestException(problem(400, error.message, "invalid_password"));
      }
      throw error;
    }
    return { reset: true };
  }
}
