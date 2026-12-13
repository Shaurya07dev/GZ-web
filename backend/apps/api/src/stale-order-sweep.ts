// Every ten minutes, cancels pending orders nobody paid for (see
// packages/db/stale-orders.ts for the rules). Same in-process timer pattern as
// the other sweeps. Turn it off with STALE_ORDER_SWEEP=false.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { cancelStalePendingOrders, withLease, type Db } from "@galleryzone/db";
import { DB } from "./db.module.ts";
import { Razorpay } from "./payments/razorpay.ts";

const EVERY_MS = 10 * 60_000;

@Injectable()
export class StaleOrderSweep implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(StaleOrderSweep.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly razorpay: Razorpay,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.STALE_ORDER_SWEEP === "false") return;
    // Wait two minutes for app warm-up so a boot flap can't flood the queue.
    const first = setTimeout(() => void this.sweep(), 2 * 60_000);
    first.unref();
    this.timer = setInterval(() => void this.sweep(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Skips the tick when another instance is sweeping.
      await withLease(this.db, "stale-order-sweep", 2 * EVERY_MS, async () => {
        const cancelled = await cancelStalePendingOrders(this.db, this.razorpay);
        if (cancelled) this.logger.log(`cancelled ${cancelled} unpaid order(s)`);
      });
    } catch (error) {
      this.logger.error(`stale-order sweep failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
