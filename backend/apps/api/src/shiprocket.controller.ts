// Receives ShipRocket's shipment-status webhooks and translates each one
// into an update on the aggregator holding (inbound: artist → aggregator,
// or the return leg), the aggregator sale (outbound: aggregator → buyer) or
// the marketplace order. The orderReference we sent at booking time keys
// the write: holding-{id}, return-{id}, sale-{id} or order-{id}. The rules
// live in shiprocket-webhook.ts; this file checks the token and sends mail.

import { Body, Controller, Headers, HttpCode, Logger, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Inject } from "@nestjs/common";
import { Collections, type Db } from "@galleryzone/db";
import { Public } from "./auth/roles.decorator.ts";
import { SkipThrottle } from "@nestjs/throttler";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import { verifyWebhookHmac, verifyWebhookSignature, type WebhookPayload } from "./shiprocket.ts";
import { applyShiprocketWebhook, type CourierNotice, type OrderStatusNotice } from "./shiprocket-webhook.ts";

@Controller("v1")
export class ShiprocketController {
  private readonly logger = new Logger(ShiprocketController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  // ShipRocket sends the shared-secret token in whichever HTTP header name
  // was selected on their webhook config screen. Default is x-api-key; we
  // also accept x-shiprocket-signature in case an older account was set up
  // with that name.
  // Route path intentionally avoids the strings "shiprocket" / "sr" / "kr" —
  // ShipRocket's own webhook config validator refuses URLs that contain
  // those keywords (security measure to prevent misconfigured webhooks
  // targeting their own infra). We call it "courier-webhook" instead.
  @Public()
  @SkipThrottle()
  @Post("shipping/courier-webhook")
  @HttpCode(200)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers("x-api-key") apiKey: string | undefined,
    @Headers("x-shiprocket-signature") legacySignature: string | undefined,
    @Body() body: WebhookPayload,
  ) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    const token = apiKey ?? legacySignature;
    // Accept either verification shape so Shiprocket's dashboard can be
    // flipped between "shared token" (current, standard plan) and HMAC
    // (enterprise plan) without a redeploy. Pre-launch audit M1 called
    // for HMAC specifically; dual-accept gives us HMAC-when-available
    // and the shared-token fallback so nothing breaks today.
    const okHmac = verifyWebhookHmac(raw, legacySignature ?? null);
    const okToken = verifyWebhookSignature(raw, token ?? null);
    if (!okHmac && !okToken) {
      // 200 so ShipRocket stops retrying but we don't act on it. Logged so
      // ops can see if a real event is failing on signature config.
      this.logger.warn(`shiprocket webhook token mismatch for order ${body?.order_id}`);
      return { received: true, matched: false };
    }
    return applyShiprocketWebhook(this.db, body ?? ({} as WebhookPayload), (notice) => void this.sendOrderStatus(notice), this.logger, (notice) => void this.sendCourierNotice(notice).catch(this.emails.swallow("courier notice")));
  }

  private sendCourierNotice(notice: CourierNotice): Promise<void> {
    const day = new Date().toISOString().slice(0, 10);
    if (notice.kind === "arrived") return this.emails.holdingArrived(notice.holdingId);
    if (notice.kind === "out_for_delivery") return this.emails.outForDelivery({ orderId: notice.orderId, day });
    return this.emails.deliveryProblem({ ...notice, day });
  }

  // The matching lifecycle email, in-app note and push. Delivered attaches
  // the Transfer-Rights handout (see emails.orderStatus), so this is how the
  // artist gets it on a courier-driven delivery, not only on admin flips.
  private async sendOrderStatus(notice: OrderStatusNotice): Promise<void> {
    try {
      // The title is read live: it's keyed off the artwork, and if it
      // changed after the order the latest one is the right one to show.
      const artworkSnap = await this.db.collection(Collections.artworks).doc(notice.artworkId).get();
      const title = (artworkSnap.data() as { title?: string } | undefined)?.title ?? "your artwork";
      await this.emails.orderStatus({
        orderId: notice.orderId,
        customerId: notice.customerId,
        artistId: notice.artistId,
        title,
        status: notice.status,
      });
    } catch (error) {
      this.emails.swallow("shiprocket order status mail")(error);
    }
  }
}
