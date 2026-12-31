// Delivers queued broadcasts (packages/db/broadcasts.ts): at once after one is
// sent, and every minute to pick up any that a restart interrupted.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { deliverBroadcasts, withLease, type Db } from "@galleryzone/db";
import { DB } from "./db.module.ts";
import { PushSender } from "./mail/push.ts";

const EVERY_MS = 60_000;

@Injectable()
export class BroadcastFanout implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BroadcastFanout.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly push: PushSender,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Skips when another instance is delivering.
      await withLease(this.db, "broadcast-fanout", 5 * EVERY_MS, () => deliverBroadcasts(this.db, (uid, message) => this.push.sendToUsers(this.db, [uid], message)));
    } catch (error) {
      this.logger.error(`broadcast delivery failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
