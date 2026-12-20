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
  approveOeuvreArtwork,
  listOeuvreArtworksForAdmin,
  listOeuvreSettlementsForAdmin,
  listOeuvreTransfersForAdmin,
  listOeuvreUsersForAdmin,
  OeuvreError,
  rejectOeuvreArtwork,
  setOeuvreArtworkCommission,
  summariseOeuvreArtistLiabilities,
  type Db,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const unlinkSchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
type UnlinkBody = z.infer<typeof unlinkSchema>;

const rejectSchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
type RejectBody = z.infer<typeof rejectSchema>;

const commissionSchema = z
  .object({
    isCommission: z.boolean(),
  })
  .strict();
type CommissionBody = z.infer<typeof commissionSchema>;

@Controller("v1/admin/oeuvre")
export class AdminOeuvreController {
  constructor(@Inject(DB) private readonly db: Db, private readonly emails: Emails) {}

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

  /** The resale-fee settlement ledger — one row per captured transfer
   *  fee, grouped by artist liability. Added 18 Dec 2026 so admin can
   *  answer "what do we owe each Oeuvre artist for royalties" at a
   *  glance. */
  @Roles("admin")
  @Get("settlements")
  async settlements() {
    const settlements = await listOeuvreSettlementsForAdmin(this.db);
    const artistLiabilities = summariseOeuvreArtistLiabilities(settlements);
    return { settlements, artistLiabilities };
  }

  /** Approve a submitted artwork — unlocks NFC + public passport. */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/approve")
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param("id") artworkId: string,
  ): Promise<{ ok: true }> {
    try {
      await approveOeuvreArtwork(this.db, artworkId, req.authUser.uid);
      void this.emails.oeuvreApproved({ artworkId }).catch(this.emails.swallow("oeuvre approved mail"));
      return { ok: true };
    } catch (error) {
      if (error instanceof OeuvreError) {
        throw error.message.startsWith("No ")
          ? new NotFoundException({ type: "about:blank", title: error.message, status: 404, code: "not_found" })
          : new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "oeuvre_error" });
      }
      throw error;
    }
  }

  /** Reject a submitted artwork with a reason — owner can edit + resubmit. */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/reject")
  async reject(
    @Req() req: AuthenticatedRequest,
    @Param("id") artworkId: string,
    @Body(new ZodValidationPipe(rejectSchema)) body: RejectBody,
  ): Promise<{ ok: true }> {
    try {
      await rejectOeuvreArtwork(this.db, artworkId, req.authUser.uid, body.reason);
      void this.emails.oeuvreRejected({ artworkId }).catch(this.emails.swallow("oeuvre rejected mail"));
      return { ok: true };
    } catch (error) {
      if (error instanceof OeuvreError) {
        throw error.message.startsWith("No ")
          ? new NotFoundException({ type: "about:blank", title: error.message, status: 404, code: "not_found" })
          : new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "oeuvre_error" });
      }
      throw error;
    }
  }

  /** Flip the commission flag (mirror of .in's "mark exclusive"). */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/mark-commission")
  async markCommission(
    @Req() req: AuthenticatedRequest,
    @Param("id") artworkId: string,
    @Body(new ZodValidationPipe(commissionSchema)) body: CommissionBody,
  ): Promise<{ ok: true }> {
    try {
      await setOeuvreArtworkCommission(this.db, artworkId, req.authUser.uid, body.isCommission);
      return { ok: true };
    } catch (error) {
      if (error instanceof OeuvreError) {
        throw error.message.startsWith("No ")
          ? new NotFoundException({ type: "about:blank", title: error.message, status: 404, code: "not_found" })
          : new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "oeuvre_error" });
      }
      throw error;
    }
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
