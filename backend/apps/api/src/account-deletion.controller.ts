// Self-service account deletion. Distinct from artist deactivation
// (deactivation.controller.ts) — deletion applies to any role and is
// irreversible on approval.
//
//   GET    /v1/account/deletion                       → any signed-in user; their request's current status
//   POST   /v1/account/deletion                       → any signed-in user; file a request (reason required)
//   DELETE /v1/account/deletion                       → any signed-in user; cancel while still pending
//   GET    /v1/admin/account-deletions                → admin; the queue
//   POST   /v1/admin/account-deletions/:userId/approve → admin; scrub PII, revoke sessions, send email
//   POST   /v1/admin/account-deletions/:userId/reject  → admin; reject with optional note

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import {
  AccountDeletionError,
  approveAccountDeletion,
  cancelAccountDeletion,
  getAccountDeletionStatus,
  listAccountDeletionRequests,
  rejectAccountDeletion,
  requestAccountDeletion,
  revokeUserSessions,
  type Db,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const requestSchema = z
  .object({
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

const decisionSchema = z
  .object({
    note: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

@Controller("v1")
export class AccountDeletionController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  @Roles("customer", "artist", "aggregator")
  @Get("account/deletion")
  async myStatus(@Req() req: AuthenticatedRequest) {
    const status = await getAccountDeletionStatus(this.db, req.authUser.uid);
    return { status };
  }

  @Roles("customer", "artist", "aggregator")
  @Throttle({ sustained: { limit: 3, ttl: 60_000 } })
  @Post("account/deletion")
  async request(@Req() req: AuthenticatedRequest, @Body(new ZodValidationPipe(requestSchema)) body: z.infer<typeof requestSchema>) {
    try {
      await requestAccountDeletion(this.db, req.authUser.uid, body.reason);
      void this.emails.deletionRequested({ userId: req.authUser.uid, reason: body.reason }).catch(this.emails.swallow("deletion requested mail"));
    } catch (error) {
      if (error instanceof AccountDeletionError)
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "deletion_refused" });
      throw error;
    }
    return { status: "pending" as const };
  }

  @Roles("customer", "artist", "aggregator")
  @Delete("account/deletion")
  async cancel(@Req() req: AuthenticatedRequest) {
    try {
      await cancelAccountDeletion(this.db, req.authUser.uid);
    } catch (error) {
      if (error instanceof AccountDeletionError) throw new NotFoundException();
      throw error;
    }
    return { status: "none" as const };
  }

  @Roles("admin")
  @Get("admin/account-deletions")
  async list() {
    const requests = await listAccountDeletionRequests(this.db);
    return { requests };
  }

  @Roles("admin")
  @Post("admin/account-deletions/:userId/approve")
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param("userId") userId: string,
    @Body(new ZodValidationPipe(decisionSchema)) body: z.infer<typeof decisionSchema>,
  ) {
    try {
      // The email picks the user's stored name/email before we scrub, so
      // send BEFORE the scrub (approveAccountDeletion overwrites them).
      await this.emails.accountDeletionConfirmed({ userId }).catch(this.emails.swallow("deletion mail"));
      await approveAccountDeletion(this.db, userId, req.authUser.uid, body.note ?? null);
      // Revoke Firebase sessions last — any error here shouldn't leave
      // the row half-approved. If revoke fails, the user doc is already
      // status=deleted so the RolesGuard rejects further requests.
      await revokeUserSessions(userId).catch(() => {});
    } catch (error) {
      if (error instanceof AccountDeletionError)
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "deletion_refused" });
      throw error;
    }
    return { userId, status: "approved" as const };
  }

  @Roles("admin")
  @Post("admin/account-deletions/:userId/reject")
  async reject(
    @Req() req: AuthenticatedRequest,
    @Param("userId") userId: string,
    @Body(new ZodValidationPipe(decisionSchema)) body: z.infer<typeof decisionSchema>,
  ) {
    try {
      await rejectAccountDeletion(this.db, userId, req.authUser.uid, body.note ?? null);
      void this.emails.deletionDeclined({ userId, note: body.note ?? null }).catch(this.emails.swallow("deletion declined mail"));
    } catch (error) {
      if (error instanceof AccountDeletionError)
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "deletion_refused" });
      throw error;
    }
    return { userId, status: "rejected" as const };
  }
}
