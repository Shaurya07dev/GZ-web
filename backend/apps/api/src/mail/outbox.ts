// Sends the queued mail (packages/db/outbox.ts): at once when one is queued,
// and every minute for retries and anything a restart left behind.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { drainOutbox, enqueueMail, withLease, type Db, type OutboxMail } from "@galleryzone/db";
import { DB } from "../db.module.ts";
import { Mailer } from "./mailer.ts";

const EVERY_MS = 60_000;

@Injectable()
export class MailOutbox implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailOutbox.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mailer: Mailer,
  ) {}

  onApplicationBootstrap(): void {
    // Without a key nothing can be sent, and queued mail should wait for one.
    if (!this.mailer.enabled) return;
    this.timer = setInterval(() => void this.drain(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async queue(mail: OutboxMail): Promise<void> {
    await enqueueMail(this.db, mail);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Skips when another instance is sending.
      await withLease(this.db, "mail-outbox", 10 * EVERY_MS, async () => {
        // Stops well inside the lease; the next tick carries on with a backlog.
        const until = Date.now() + 2 * EVERY_MS;
        while (Date.now() < until && (await drainOutbox(this.db, (mail) => this.mailer.trySend(mail))) > 0);
      });
    } catch (error) {
      this.logger.error(`mail outbox failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
