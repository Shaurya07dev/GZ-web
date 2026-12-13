// The artist's side of a marketplace order (BH-12): confirm it, then mark it
// Ready to ship, which is what books the courier.

import { randomUUID } from "node:crypto";
import { BadRequestException, Body, ConflictException, Controller, HttpCode, Inject, Logger, Param, Post, Req } from "@nestjs/common";
import { z } from "zod";
import {
  Collections,
  assertNfcDispatchAllowed,
  confirmOrder,
  courierBooked,
  courierPhone,
  enqueueShipmentBooking,
  getArtistOrder,
  hasShipment,
  imageUrlFor,
  markOrderPacked,
  type Db,
  type OrderDoc,
  type OrderPacking,
  type ProfileDoc,
  type UserDoc,
} from "@galleryzone/db";
import type { AppEnv } from "@galleryzone/config";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB, ENV } from "./db.module.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import { uploadUrlSchema, type UploadUrlBody } from "./images.controller.ts";
import { Emails } from "./mail/emails.ts";
import { BookingInProgressError, bookOutboundOrderShipment } from "./shiprocket-booking.ts";
import { Storage } from "./storage.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const centimetres = z.number().positive().max(300);
const readyToShipSchema = z
  .object({
    weightKg: z.number().positive().max(100),
    lengthCm: centimetres,
    breadthCm: centimetres,
    heightCm: centimetres,
    /** Photos of the packed parcel. */
    photoUrls: z.array(z.string().url().max(2000).startsWith("https://")).min(1).max(8),
  })
  .strict();

@Controller("v1/artist/orders")
export class ArtistFulfilmentController {
  private readonly logger = new Logger(ArtistFulfilmentController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
    private readonly ewayBill: EwayBillService,
    private readonly storage: Storage,
    @Inject(ENV) private readonly env: AppEnv,
  ) {}

  private tell(orderId: string, order: OrderDoc, artistId: string, title: string, status: "confirmed" | "packed") {
    void this.emails
      .orderStatus({ orderId, customerId: order.customerId, artistId, title, status })
      .catch(this.emails.swallow("order status mail"));
  }

  @Roles("artist")
  @HttpCode(200)
  @Post(":id/confirm")
  async confirm(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const { order, artwork, changed } = await confirmOrder(this.db, id, req.authUser.uid);
    if (changed) this.tell(id, order, req.authUser.uid, artwork.title, "confirmed");
    return { orderId: id, status: "confirmed" };
  }

  /** Where to PUT one photo of the packed parcel; `url` then goes into Ready to ship's `photoUrls`. */
  @Roles("artist")
  @Post(":id/packing-photos/upload-url")
  async packingPhotoUploadUrl(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(uploadUrlSchema)) body: UploadUrlBody) {
    const { order } = await getArtistOrder(this.db, id, req.authUser.uid);
    if (order.status !== "confirmed" && order.status !== "packed") {
      throw new ConflictException({ type: "about:blank", title: `Packing photos can't be added to an order that is "${order.status}"`, status: 409, code: "not_ready_to_ship" });
    }
    const key = `packing/${id}/${randomUUID().replaceAll("-", "")}.${body.contentType.replace("image/", "").replace("jpeg", "jpg")}`;
    const uploadUrl = await this.storage.presignUpload(key, body.contentType, body.contentLength);
    return { key, uploadUrl, url: imageUrlFor(this.env.publicApiUrl, key), expiresInSeconds: 600, method: "PUT", headers: { "Content-Type": body.contentType } };
  }

  @Roles("artist")
  @HttpCode(200)
  @Post(":id/ready-to-ship")
  async readyToShip(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(readyToShipSchema)) body: OrderPacking) {
    const artistId = req.authUser.uid;
    const current = await getArtistOrder(this.db, id, artistId);
    if (current.order.status !== "confirmed" && current.order.status !== "packed") {
      throw new ConflictException({
        type: "about:blank",
        title: current.order.status === "paid" ? "Confirm the order first" : `This order is "${current.order.status}" and can't be marked ready to ship`,
        status: 409,
        code: "not_ready_to_ship",
      });
    }
    // Everything the artist can put right is checked before anything is written.
    if (!hasShipment(current.order)) {
      await this.assertPickupDetails(artistId);
      await assertNfcDispatchAllowed(this.db, current.order.artworkId, { channel: "marketplace", refId: id });
    }

    const { order, artwork, changed } = await markOrderPacked(this.db, id, artistId, body);
    if (changed) this.tell(id, order, artistId, artwork.title, "packed");

    try {
      await bookOutboundOrderShipment(this.db, id, this.ewayBill);
    } catch (error) {
      // The order stays packed: the artist has done their part. The sweep
      // retries from the queue (BH-13).
      if (!(error instanceof BookingInProgressError)) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.error(`courier booking failed for order ${id}: ${reason}`);
        await enqueueShipmentBooking(this.db, { kind: "outbound_order", subjectId: id, error: reason }).catch((e) =>
          this.logger.error(`could not queue the booking retry for order ${id}: ${String(e)}`),
        );
        void this.emails.courierBookingFailed({ orderId: id, reason }).catch(this.emails.swallow("courier booking failed mail"));
      }
    }

    const after = (await this.db.collection(Collections.orders).doc(id).get()).data() as OrderDoc;
    return {
      orderId: id,
      status: after.status,
      /** False while we are still arranging the courier. */
      booked: courierBooked(after),
      trackingId: after.shiprocketTrackingId ?? null,
      carrier: after.shiprocketCarrier ?? null,
      labelUrl: after.shiprocketLabelUrl ?? null,
      pickupScheduledDate: after.pickupScheduledDate ?? null,
      estimatedDeliveryDate: after.estimatedDeliveryDate ?? null,
    };
  }

  /** The courier is sent to the artist, so they need an address and a number they answer. */
  private async assertPickupDetails(artistId: string): Promise<void> {
    const [profileSnap, userSnap] = await Promise.all([
      this.db.collection(`users/${artistId}/profile`).doc("data").get(),
      this.db.collection(Collections.users).doc(artistId).get(),
    ]);
    const profile = profileSnap.data() as ProfileDoc | undefined;
    if (!profile?.pickupLine1 || !profile.pickupPincode) {
      throw new BadRequestException({ type: "about:blank", title: "Add your pickup address in My Profile first", status: 400, code: "pickup_address_required" });
    }
    if (!courierPhone((userSnap.data() as UserDoc | undefined)?.phone)) {
      throw new BadRequestException({ type: "about:blank", title: "Add a 10-digit mobile number in My Profile, so the courier can call you", status: 400, code: "pickup_phone_required" });
    }
  }
}
