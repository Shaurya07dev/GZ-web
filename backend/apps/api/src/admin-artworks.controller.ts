import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from "@nestjs/common";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { NotFoundException } from "@nestjs/common";
import { FirestoreRateConfigStore, clearReservation, getArtworkForAdmin, adminPage, pageArtworksForAdmin, readActiveReservation, setArtworkRarity, delistArtwork, getAuditLog, artworkRarityValues, reindexAllListings, refreshListing, Collections, type Db } from "@galleryzone/db";
import { loadActiveRates } from "@galleryzone/config";
import { activeHoldingForArtwork, adminPullBackHolding, decideHoldingExtension, listAggregatorHoldings, listPendingExtensionRequests, AggregatorReadError, HoldingLifecycleError } from "@galleryzone/db";
import { NfcError, adminUnlinkNfcTag, getNfcOverview, nfcStateViewOf, overrideShipmentGate, type ArtworkDoc } from "@galleryzone/db";
import { decideHoldingExtensionInputSchema, nfcReasonInputSchema, type DecideHoldingExtensionInput, type NfcReasonInput, type NfcStateDto } from "@galleryzone/contracts";
import { BadRequestException } from "@nestjs/common";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";
import { CacheKeys, ReadCache } from "./read-cache.ts";
import { Emails } from "./mail/emails.ts";

const raritySchema = z.object({ rarity: z.enum([...artworkRarityValues]) }).strict();
type RarityBody = z.infer<typeof raritySchema>;

const promoteSchema = z
  .object({
    /** ISO-8601 timestamp when the pin expires, or null to clear. */
    promotedUntil: z.string().datetime().nullable(),
  })
  .strict()
  .refine(
    (v) => v.promotedUntil === null || new Date(v.promotedUntil).getTime() > Date.now(),
    { message: "promotedUntil must be in the future" },
  );
type PromoteBody = z.infer<typeof promoteSchema>;

@Controller("v1/admin")
export class AdminArtworksController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cache: ReadCache,
    private readonly emails: Emails,
  ) {}

  @Roles("admin")
  @Get("artworks")
  async list(@Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
    return pageArtworksForAdmin(this.db, rates, adminPage(limit, cursor));
  }

  @Roles("admin")
  @Get("artworks/:id")
  async one(@Param("id") id: string) {
    const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
    const artwork = await getArtworkForAdmin(this.db, id, rates);
    if (!artwork) throw new NotFoundException({ type: "about:blank", title: "Artwork not found", status: 404, code: "not_found" });
    return artwork;
  }

  @Roles("admin")
  @Post("artworks/:id/rarity")
  async setRarity(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(raritySchema)) body: RarityBody) {
    await setArtworkRarity(this.db, id, body.rarity, req.authUser.uid);
    this.cache.clear();
    return { rarity: body.rarity };
  }

  /**
   * Admin pins (or unpins) a piece to the top of the marketplace grid.
   * `promotedUntil` is an ISO string; null clears the pin. The read-cache
   * is busted so the next marketplace fetch sees the new order.
   */
  @Roles("admin")
  @Post("artworks/:id/promote")
  async promote(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(promoteSchema)) body: PromoteBody,
  ) {
    const ref = this.db.collection(Collections.artworks).doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new NotFoundException({
        type: "about:blank",
        title: "Artwork not found",
        status: 404,
        code: "not_found",
      });
    }
    await ref.update({
      promotedUntil: body.promotedUntil ? Timestamp.fromDate(new Date(body.promotedUntil)) : null,
    });
    await this.db.collection(Collections.auditLog).add({
      adminId: req.authUser.uid,
      action: body.promotedUntil ? "artwork.promoted" : "artwork.unpromoted",
      entityType: "artwork",
      entityId: id,
      entityLabel: null,
      detail: body.promotedUntil ? `until ${body.promotedUntil}` : null,
      createdAt: FieldValue.serverTimestamp(),
    });
    this.cache.clear();
    return { promotedUntil: body.promotedUntil };
  }

  @Roles("admin")
  @Post("artworks/:id/delist")
  async delist(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await delistArtwork(this.db, id, req.authUser.uid);
    this.cache.clear();
    // Pulling a live piece off the marketplace used to be silent to the artist.
    void this.emails.artworkDelisted({ artworkId: id }).catch(this.emails.swallow("delist mail"));
    return { status: "returned" };
  }

  /** Rebuild every artwork's denormalised listing projection (after a rate change, a migration, or on suspicion). */
  @Roles("admin")
  @Post("artworks/reindex")
  async reindex() {
    const count = await reindexAllListings(this.db);
    this.cache.clear();
    return { reindexed: count };
  }

  @Roles("admin")
  @Post("artworks/:id/reindex")
  async reindexOne(@Param("id") id: string) {
    const listing = await refreshListing(this.db, id);
    this.cache.clear();
    return { reindexed: listing ? 1 : 0 };
  }

  // --- Reservations (concurrent-buyer protection) -------------------------
  // Added 16 Nov 2026 alongside the artworkReservations collection. An
  // admin may need to force-clear a reservation when a buyer's payment
  // flow stalled past the 10-minute window but the client-driven abandon
  // never fired (phone died, browser crashed, Razorpay silently hung).
  // Normally the next successful claim overwrites, but a different buyer
  // still has to actually try — meanwhile the piece looks "reserved" on
  // the marketplace. This endpoint gives admin an immediate unlock.

  @Roles("admin")
  @Get("artworks/:id/reservation")
  async currentReservation(@Param("id") id: string) {
    const r = await readActiveReservation(this.db, id);
    return {
      reserved: Boolean(r),
      heldByCustomerId: r?.customerId ?? null,
      expiresAt: r?.expiresAt ?? null,
      secondsRemaining: r?.secondsRemaining ?? 0,
    };
  }

  @Roles("admin")
  @HttpCode(204)
  @Post("artworks/:id/reservation/clear")
  async clearReservation(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
  ) {
    await clearReservation(this.db, id);
    // Audit so a cleared-then-re-locked piece is traceable to who did the
    // unblock. Same shape as the other admin audit rows.
    await this.db.collection(Collections.auditLog).add({
      adminId: req.authUser.uid,
      action: "artwork.reservation_cleared",
      entityType: "artwork",
      entityId: id,
      entityLabel: null,
      detail: null,
      createdAt: new Date(),
    });
  }

  // --- NFC (NFC_IMPLEMENTATION.md §4.3, §4.4, §13) ------------------------------

  /** Resets a link made to a defective chip. Only before the lock: afterwards the chip stays locked whatever the server says. */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/nfc/unlink")
  async nfcUnlink(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(nfcReasonInputSchema)) body: NfcReasonInput): Promise<NfcStateDto> {
    const result = await adminUnlinkNfcTag(this.db, { artworkId: id, reason: body.reason, adminUid: req.authUser.uid });
    if (result.changed) this.cache.clear();
    return nfcStateViewOf(result);
  }

  /** Last resort: lets one piece be dispatched without a locked tag (legacy pieces from before the feature). */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/nfc/skip-shipment-gate")
  async nfcSkipShipmentGate(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(nfcReasonInputSchema)) body: NfcReasonInput) {
    const { artistId: _artistId, ...result } = await overrideShipmentGate(this.db, { artworkId: id, reason: body.reason, adminUid: req.authUser.uid });
    this.cache.clear();
    return result;
  }

  /** Chases the artist by email to link or lock the tag (§5.3). Not a state change, so it is not audit-logged. */
  @Roles("admin")
  @HttpCode(200)
  @Post("artworks/:id/nfc/remind")
  async nfcRemind(@Param("id") id: string) {
    const artwork = (await this.db.collection(Collections.artworks).doc(id).get()).data() as ArtworkDoc | undefined;
    if (!artwork) throw new NotFoundException({ type: "about:blank", title: "Artwork not found", status: 404, code: "not_found" });
    if (artwork.nfcLockedAt) throw new NfcError("nfc_already_locked", "This artwork's tag is already locked, so there is nothing to remind the artist about.");
    await this.emails.nfcLockReminder({ artworkId: id, artistId: artwork.artistId, title: artwork.title, stage: "nudge", linkedAt: artwork.nfcLinkedAt?.toDate() ?? null });
    return { sent: true };
  }

  /** Counts of unlinked / linked-unlocked / locked pieces, who is still to lock, and the events that mean a chip failed or the process is being bypassed. */
  @Roles("admin")
  @Get("nfc/overview")
  nfcOverview() {
    return getNfcOverview(this.db);
  }

  @Roles("admin")
  @Get("aggregators/:id/holdings")
  async aggregatorHoldings(@Param("id") id: string) {
    return { holdings: await listAggregatorHoldings(this.db, id) };
  }

  @Roles("admin")
  @Get("artworks/:id/holding")
  async activeHolding(@Param("id") id: string) {
    return { holding: await activeHoldingForArtwork(this.db, id) };
  }

  /**
   * The admin moderation queue for aggregator extension requests.
   *
   * Aggregators can POST to /v1/aggregator/holdings/:id/extension to ask
   * for more time, and the POST already lands and sits with status=pending
   * on the holding. But until now nothing surfaced the queue to admins —
   * which is why requests had been piling up invisibly. 9 Nov 2026.
   */
  @Roles("admin")
  @Get("holdings/extensions/pending")
  async pendingExtensions() {
    return { holdings: await listPendingExtensionRequests(this.db) };
  }

  @Roles("admin")
  @Post("holdings/:id/pull-back")
  async pullBack(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    try {
      const holding = await adminPullBackHolding(this.db, id, req.authUser.uid);
      void this.emails.holdingReturned(id, { recalled: true }).catch(this.emails.swallow("holding recalled mail"));
      this.cache.clear();
      return { holding };
    } catch (error) {
      if (error instanceof AggregatorReadError) {
        if (error.message.startsWith("No ")) throw new NotFoundException({ type: "about:blank", title: "Holding not found", status: 404, code: "not_found" });
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "conflict" });
      }
      throw error;
    }
  }

  /** Answer an aggregator's request to keep a piece past its window. Approving moves the window's end out by one placement. */
  @Roles("admin")
  @Post("holdings/:id/extension/approve")
  approveExtension(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(decideHoldingExtensionInputSchema)) body: DecideHoldingExtensionInput) {
    return this.decideExtension(req, id, "approved", body);
  }

  @Roles("admin")
  @Post("holdings/:id/extension/decline")
  declineExtension(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(decideHoldingExtensionInputSchema)) body: DecideHoldingExtensionInput) {
    return this.decideExtension(req, id, "declined", body);
  }

  private async decideExtension(req: AuthenticatedRequest, id: string, decision: "approved" | "declined", body: DecideHoldingExtensionInput) {
    try {
      const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
      const result = await decideHoldingExtension(this.db, { holdingId: id, adminId: req.authUser.uid, decision, note: body.note, rates });
      this.cache.clear();
      void this.emails
        .holdingExtensionDecided({ holdingId: id, artworkId: result.artworkId, aggregatorId: result.aggregatorId, approved: decision === "approved", newExpiresAt: result.newExpiresAt, note: body.note?.trim() || null })
        .catch(this.emails.swallow("holding extension decided mail"));
      return { holding: result.holding };
    } catch (error) {
      if (error instanceof HoldingLifecycleError) {
        if (error.message.startsWith("No ")) throw new NotFoundException({ type: "about:blank", title: "Holding not found", status: 404, code: "not_found" });
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "conflict" });
      }
      throw error;
    }
  }

  @Roles("admin")
  @Get("audit-log")
  auditLog() {
    return getAuditLog(this.db);
  }
}
