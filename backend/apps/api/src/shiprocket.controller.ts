// Receives ShipRocket's shipment-status webhooks and translates each one
// into an update on either the aggregator holding (inbound: artist →
// aggregator) or the aggregator sale (outbound: aggregator → buyer). The
// orderReference we sent at booking time keys the write: holding-{id} for
// inbound, sale-{id} for outbound.

import { Body, Controller, Headers, HttpCode, Logger, Post, Req } from "@nestjs/common";
import { Timestamp } from "firebase-admin/firestore";
import type { Request } from "express";
import { Inject } from "@nestjs/common";
import { Collections, type Db, type OrderDoc } from "@galleryzone/db";
import { Public } from "./auth/roles.decorator.ts";
import { SkipThrottle } from "@nestjs/throttler";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import {
  stageFromWebhook,
  verifyWebhookHmac,
  verifyWebhookSignature,
  type WebhookPayload,
} from "./shiprocket.ts";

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
      this.logger.warn(`shiprocket webhook token mismatch for order ${body.order_id}`);
      return { received: true, matched: false };
    }
    if (!body.order_id || !body.current_status) {
      return { received: true, matched: false };
    }

    const stage = stageFromWebhook(body.current_status);
    const patch = {
      shiprocketStage: stage,
      trackingId: body.awb_code ?? null,
      carrier: body.courier_name ?? null,
      trackedAt: Timestamp.now(),
    };

    if (body.order_id.startsWith("holding-")) {
      const holdingId = body.order_id.slice("holding-".length);
      const holdingRef = this.db
        .collection(Collections.aggregatorHoldings)
        .doc(holdingId);
      // On the FIRST transition to "delivered", stamp receivedAt and
      // recompute expiresAt = receivedAt + 30d so the display window
      // starts from when the aggregator physically received the piece,
      // not from reservation time. Client-flagged bug, audit 9.1.
      //
      // Idempotent: we only stamp receivedAt if it's currently null,
      // so a repeated "delivered" webhook can't push the window out.
      const extraPatch: Record<string, unknown> = {};
      if (stage === "delivered") {
        const existing = (await holdingRef.get()).data() as
          | { receivedAt?: unknown }
          | undefined;
        if (!existing?.receivedAt) {
          const now = Timestamp.now();
          extraPatch.receivedAt = now;
          // 30-day placement window from delivery. Hardcoded 30 because
          // rates.aggregatorPlacementDays is the SAME number; reading
          // the rate here would need loadActiveRates + plumbing. 30
          // days from arrival is universal in the client's model.
          extraPatch.expiresAt = Timestamp.fromMillis(
            now.toMillis() + 30 * 24 * 60 * 60 * 1000,
          );
        }
      }
      await holdingRef.set(
        {
          inboundShiprocketStage: patch.shiprocketStage,
          inboundTrackingId: patch.trackingId,
          inboundCarrier: patch.carrier,
          inboundTrackedAt: patch.trackedAt,
          ...extraPatch,
        },
        { merge: true },
      );
      return { received: true, matched: true, leg: "inbound", stage };
    }

    if (body.order_id.startsWith("sale-")) {
      const saleId = body.order_id.slice("sale-".length);
      await this.db
        .collection(Collections.aggregatorSales)
        .doc(saleId)
        .set(patch, { merge: true });
      return { received: true, matched: true, leg: "outbound", stage };
    }

    if (body.order_id.startsWith("return-")) {
      // Aggregator → artist return. Writes to the holding's return-*
      // fields rather than overwriting the inbound tracking that still
      // records how the piece first got to the aggregator. 9 Nov 2026.
      const holdingId = body.order_id.slice("return-".length);
      await this.db
        .collection(Collections.aggregatorHoldings)
        .doc(holdingId)
        .set(
          {
            returnShiprocketStage: patch.shiprocketStage,
            returnTrackingId: patch.trackingId,
            returnCarrier: patch.carrier,
            returnTrackedAt: patch.trackedAt,
          },
          { merge: true },
        );
      return { received: true, matched: true, leg: "return", stage };
    }

    if (body.order_id.startsWith("order-")) {
      // Marketplace purchase (artist → buyer). Mirror the tracking row on
      // the Order doc AND advance Order.status along the fulfilment
      // ladder so the buyer's order detail reflects the real courier
      // state without admin clicking buttons. 9 Nov 2026.
      const orderId = body.order_id.slice("order-".length);
      const orderRef = this.db.collection(Collections.orders).doc(orderId);
      const rawNextStatus: OrderDoc["status"] | null = stage === "delivered"
        ? "delivered"
        : stage === "in_transit" || stage === "out_for_delivery"
          ? "transit"
          : stage === "pickup"
            ? "packed"
            : null;
      // Monotonic guard — refuse backwards status transitions. Shiprocket
      // has been observed sending stale webhooks (pickup after delivered)
      // under load. Without this check we'd clobber a delivered order
      // back to packed, re-fire the packed email, and break the buyer's
      // timeline. Audit 6.4, 28 Nov 2026.
      let nextStatus = rawNextStatus;
      if (nextStatus) {
        const existing = await orderRef.get();
        const existingStatus = (existing.data() as OrderDoc | undefined)?.status;
        const rank: Record<string, number> = {
          pending: 0,
          paid: 1,
          packed: 2,
          transit: 3,
          delivered: 4,
          cancelled: 5,
        };
        const existingRank = existingStatus ? (rank[existingStatus] ?? -1) : -1;
        const nextRank = rank[nextStatus] ?? -1;
        if (nextRank < existingRank) {
          this.logger.warn(
            `shiprocket webhook refused: ${orderId} is ${existingStatus}, won't rewind to ${nextStatus}`,
          );
          nextStatus = null;
        }
      }
      await orderRef.set(
        {
          shiprocketStage: patch.shiprocketStage,
          shiprocketTrackingId: patch.trackingId,
          shiprocketCarrier: patch.carrier,
          shiprocketTrackedAt: patch.trackedAt,
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        { merge: true },
      );
      // Also append to the order status events subcollection so the
      // customer's order-detail timeline shows the dated step.
      if (nextStatus) {
        await this.db
          .collection(`orders/${orderId}/statusHistory`)
          .add({ status: nextStatus, changedAt: patch.trackedAt });
        // Fire the matching lifecycle email. Delivered specifically
        // attaches the Transfer-Rights handout (see emails.orderStatus),
        // so this path is how the artist actually gets it on a real
        // courier-driven delivery — not just admin manual flips.
        const snap = await orderRef.get();
        const order = snap.data() as OrderDoc | undefined;
        if (order) {
          // Fetch the artwork title live — it's keyed off the artwork,
          // not the order, and the invoice snapshot (which carries
          // description lines rather than a single title) isn't a
          // clean source. Artwork edits after the order shouldn't
          // affect this email — if the title changed, the latest one
          // is the right one to show now.
          const artworkSnap = await this.db
            .collection(Collections.artworks)
            .doc(order.artworkId)
            .get();
          const title =
            (artworkSnap.data() as { title?: string } | undefined)?.title ??
            "your artwork";
          void this.emails
            .orderStatus({
              orderId,
              customerId: order.customerId,
              artistId: order.artistId ?? null,
              title,
              status: nextStatus,
            })
            .catch(this.emails.swallow("shiprocket order status mail"));
        }
      }
      return { received: true, matched: true, leg: "order", stage, status: nextStatus };
    }

    this.logger.warn(`shiprocket webhook: unknown order_id prefix: ${body.order_id}`);
    return { received: true, matched: false };
  }
}
