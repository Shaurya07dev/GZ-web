// Admin inbox for money that Razorpay captured on orders that were
// already cancelled by the time the webhook arrived -- the buyer closed
// the sheet fast and /abandon raced the webhook. Rows are written from
// the webhook catch path (payments.controller.ts) so admin never has
// to grep logs to find them.
//
//   GET   /v1/admin/orphan-payments           list, newest first
//   PATCH /v1/admin/orphan-payments/:id       status change + optional note

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  OrphanPaymentError,
  listOrphanPayments,
  orphanPaymentStatuses,
  setOrphanPaymentStatus,
  type Db,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const patchSchema = z
  .object({
    status: z.enum(orphanPaymentStatuses),
    adminNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

@Controller("v1")
export class OrphanPaymentsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Roles("admin")
  @Get("admin/orphan-payments")
  async list() {
    const rows = await listOrphanPayments(this.db);
    return { rows };
  }

  @Roles("admin")
  @Patch("admin/orphan-payments/:id")
  async setStatus(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(patchSchema)) body: z.infer<typeof patchSchema>,
  ) {
    try {
      await setOrphanPaymentStatus(this.db, id, body.status, req.authUser.uid, body.adminNote ?? null);
    } catch (error) {
      if (error instanceof OrphanPaymentError) throw new NotFoundException();
      // Guard against unexpected shapes without swallowing silently.
      if (error instanceof Error && error.message.includes("invalid")) {
        throw new BadRequestException({
          type: "about:blank",
          title: error.message,
          status: 400,
          code: "invalid_request",
        });
      }
      throw error;
    }
    return { id, status: body.status };
  }
}
