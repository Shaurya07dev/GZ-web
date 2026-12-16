// Admin console for Oeuvre (galleryzone.art self-custody).
// See docs/OEUVRE_PLAN.md §7 for the admin section scope.
//
// Routes:
//   GET  /v1/admin/oeuvre/users                       — everyone with the oeuvre role
//   GET  /v1/admin/oeuvre/artworks                    — every registered piece
//   GET  /v1/admin/oeuvre/transfers                   — full transfer audit log
//   POST /v1/admin/oeuvre/artworks/:id/unlink-nfc     — admin force-unlink a tag

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  adminUnlinkOeuvreNfc,
  listOeuvreArtworksForAdmin,
  listOeuvreTransfersForAdmin,
  listOeuvreUsersForAdmin,
  OeuvreError,
  type Db,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const unlinkSchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
type UnlinkBody = z.infer<typeof unlinkSchema>;

@Controller("v1/admin/oeuvre")
export class AdminOeuvreController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Roles("admin")
  @Get("users")
  async users() {
    const users = await listOeuvreUsersForAdmin(this.db);
    return { users };
  }

  @Roles("admin")
  @Get("artworks")
  async artworks() {
    const artworks = await listOeuvreArtworksForAdmin(this.db);
    return { artworks };
  }

  @Roles("admin")
  @Get("transfers")
  async transfers() {
    const transfers = await listOeuvreTransfersForAdmin(this.db);
    return { transfers };
  }

  /** Force-unlink an NFC tag — for defective chips, stolen-piece reports,
   *  or mis-link corrections. Does NOT clear the physical lockedAt (a
   *  locked tag stays locked whatever the server says); this just frees
   *  the artwork to accept a replacement tag. Audit-logged with the
   *  admin's reason. */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/unlink-nfc")
  async unlinkNfc(
    @Req() req: AuthenticatedRequest,
    @Param("id") artworkId: string,
    @Body(new ZodValidationPipe(unlinkSchema)) body: UnlinkBody,
  ): Promise<{ ok: true }> {
    try {
      await adminUnlinkOeuvreNfc(this.db, artworkId, req.authUser.uid, body.reason);
      return { ok: true };
    } catch (error) {
      if (error instanceof OeuvreError) {
        if (error.message.startsWith("No ")) {
          throw new NotFoundException({ type: "about:blank", title: error.message, status: 404, code: "not_found" });
        }
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "oeuvre_error" });
      }
      throw error;
    }
  }
}
