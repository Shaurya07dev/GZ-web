// The timed messages: finish setting up (day 2 and day 7), a cash sale's payment
// due or late, and the weekly digest. Who is due is worked out in
// packages/db/reminders.ts; each goes out once because of its key.
//
// Runs hourly inside the API process, like the other sweeps, and only between
// 10:00 and 20:00 India time. Turn it off with REMINDER_SWEEP=false.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { dueRemittanceReminders, dueSetupReminders, dueWeeklyDigest, isDaytimeInIndia, withLease, type Db } from "@galleryzone/db";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";

const EVERY_MS = 60 * 60_000;

@Injectable()
export class ReminderSweep implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReminderSweep.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.REMINDER_SWEEP === "false") return;
    const first = setTimeout(() => void this.sweep(), 3 * 60_000);
    first.unref();
    this.timer = setInterval(() => void this.sweep(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(now = Date.now()): Promise<void> {
    if (this.running || !isDaytimeInIndia(now)) return;
    this.running = true;
    try {
      // Skips the tick when another instance is sweeping.
      await withLease(this.db, "reminder-sweep", 2 * EVERY_MS, async () => {
        // One failing job must not stop the others.
        await this.job("setup reminders", async () => {
          for (const r of await dueSetupReminders(this.db, now)) await this.emails.setupReminder(r).catch(this.emails.swallow("setup reminder"));
        });
        await this.job("remittance reminders", async () => {
          for (const r of await dueRemittanceReminders(this.db, now)) await this.emails.remittanceReminder(r).catch(this.emails.swallow("remittance reminder"));
        });
        await this.job("weekly digest", async () => {
          const digest = await dueWeeklyDigest(this.db, now);
          if (!digest) return;
          for (const uid of digest.uids) await this.emails.weeklyDigest({ uid, week: digest.week, total: digest.total, pieces: digest.pieces }).catch(this.emails.swallow("weekly digest"));
          await digest.done();
        });
      });
    } catch (error) {
      this.logger.error(`reminder sweep failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }

  private async job(name: string, run: () => Promise<void>): Promise<void> {
    await run().catch((error: unknown) => this.logger.error(`${name} failed: ${String(error)}`));
  }
}
