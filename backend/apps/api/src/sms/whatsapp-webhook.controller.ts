// Meta calls this for WhatsApp replies and delivery reports.
//   GET  /v1/whatsapp/webhook  the one-time handshake when the URL is saved in Meta's dashboard
//   POST /v1/whatsapp/webhook  events, signed with the Meta app secret

import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, Logger, Post, Query, Req } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import type { AppEnv } from "@galleryzone/config";
import { recordWhatsAppFailure, setWhatsAppByPhone, type Db } from "@galleryzone/db";
import { Public } from "../auth/roles.decorator.ts";
import { DB, ENV } from "../db.module.ts";
import { WhatsAppSender } from "./whatsapp.ts";
import { validMetaSignature, whatsAppEvents, type WhatsAppWebhookBody } from "./whatsapp-webhook.ts";

@Controller("v1/whatsapp/webhook")
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: AppEnv,
    private readonly sender: WhatsAppSender,
  ) {}

  @Public()
  @Get()
  handshake(@Query("hub.mode") mode?: string, @Query("hub.verify_token") token?: string, @Query("hub.challenge") challenge?: string): string {
    const expected = this.env.whatsapp?.webhookVerifyToken;
    // Digits only: whatever is echoed here is shown to a browser as a page.
    if (mode !== "subscribe" || !expected || token !== expected || !/^\d+$/.test(challenge ?? "")) throw new ForbiddenException();
    return challenge!;
  }

  @Public()
  @SkipThrottle()
  @Post()
  @HttpCode(200)
  async events(@Req() req: Request & { rawBody?: Buffer }, @Headers("x-hub-signature-256") signature: string | undefined, @Body() body: WhatsAppWebhookBody) {
    const secret = this.env.whatsapp?.appSecret;
    if (!secret || !req.rawBody || !validMetaSignature(req.rawBody, signature, secret)) throw new ForbiddenException();
    for (const event of whatsAppEvents(body)) {
      if (event.kind === "failed") {
        this.logger.warn(`WhatsApp message ${event.messageId} was not delivered: ${event.error}`);
        await recordWhatsAppFailure(this.db, event.messageId, event.error);
        continue;
      }
      const changed = await setWhatsAppByPhone(this.db, event.phone, event.kind === "in");
      if (!changed) continue;
      await this.sender.sendText(
        event.phone,
        event.kind === "in" ? "WhatsApp updates from GalleryZone are back on." : "Done. GalleryZone won't send you updates on WhatsApp any more. Reply START to switch them back on.",
      );
    }
    return { received: true };
  }
}
