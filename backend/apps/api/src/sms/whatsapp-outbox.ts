// Sends the queued WhatsApp messages (packages/db/whatsapp-outbox.ts): at once
// when one is queued, and every minute for retries. The email outbox's twin.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { drainWhatsAppOutbox, enqueueWhatsApp, withLease, type Db, type WhatsAppJob } from "@galleryzone/db";
import { DB } from "../db.module.ts";
import { WhatsAppSender } from "./whatsapp.ts";

const EVERY_MS = 60_000;

@Injectable()
export class WhatsAppOutbox implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppOutbox.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sender: WhatsAppSender,
  ) {}

  /** False until WHATSAPP_UPDATES=true, which waits for Meta to approve the templates. */
  get enabled(): boolean {
    return this.sender.updatesEnabled;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.drain(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async queue(key: string, uid: string, job: WhatsAppJob): Promise<void> {
    if (await enqueueWhatsApp(this.db, { key, uid, job })) void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Skips when another instance is sending.
      await withLease(this.db, "whatsapp-outbox", 10 * EVERY_MS, async () => {
        const until = Date.now() + 2 * EVERY_MS;
        while (Date.now() < until && (await drainWhatsAppOutbox(this.db, (job) => this.sender.sendUpdate(job.body))) > 0);
      });
    } catch (error) {
      this.logger.error(`WhatsApp outbox failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
