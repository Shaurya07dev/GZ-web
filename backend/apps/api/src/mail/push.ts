// Push notifications via Firebase Cloud Messaging — audit §8.
//
// Thin wrapper around firebase-admin/messaging. Scoped to transactional +
// opt-in categories; honours the user's notificationPreferences.pushEnabled
// flag before sending.
//
// Rules:
//   - never throws into the caller (same contract as Mailer.send),
//   - uses sendEachForMulticast so one dead token can't block the rest,
//   - prunes tokens that FCM reports as unregistered or invalid.

import { Injectable, Logger } from "@nestjs/common";
import { getMessaging } from "firebase-admin/messaging";
import type { Firestore } from "firebase-admin/firestore";
import {
  listFcmTokens,
  readNotificationPreferences,
  revokeFcmToken,
} from "@galleryzone/db";

export interface PushPayload {
  title: string;
  body: string;
  /** Optional deep-link path, e.g. "/account/orders/abc". The client is
   *  responsible for routing. */
  url?: string | null;
  /** The inbox copy, so opening the push marks it read. */
  notificationId?: string;
}

@Injectable()
export class PushSender {
  private readonly logger = new Logger(PushSender.name);
  private available = true;

  /**
   * Push to every registered device of these accounts, unless they switched
   * push off. Mirrors the mailer: silent no-op without credentials, swallows
   * errors so a transactional flow never fails on a push failure.
   */
  async sendToUsers(db: Firestore, uids: string[], payload: PushPayload): Promise<number> {
    let sent = 0;
    for (const uid of uids) {
      if (!this.available) break;
      const tokens = await listFcmTokens(db, uid);
      if (!tokens.length) continue;
      const prefs = await readNotificationPreferences(db, uid).catch(() => null);
      if (prefs === null || prefs.pushEnabled) sent += await this.sendTokens(db, uid, tokens, payload);
    }
    return sent;
  }

  private async sendTokens(
    db: Firestore,
    uid: string,
    tokens: string[],
    payload: PushPayload,
  ): Promise<number> {
    try {
      const res = await getMessaging().sendEachForMulticast({
        tokens,
        notification: { title: payload.title.slice(0, 100), body: payload.body.slice(0, 240) },
        data: {
          ...(payload.url ? { url: payload.url.slice(0, 500) } : {}),
          ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
        },
        // "updates" is the channel MainActivity.kt creates; Android shows and rings it as important.
        android: { priority: "high", notification: { channelId: "updates" } },
        apns: { payload: { aps: { sound: "default" } } },
      });
      // Prune invalidated tokens — FCM returns per-token errors. Not on "invalid-argument": that
      // can mean the message itself was wrong, and would sign every phone off push at once.
      for (let i = 0; i < res.responses.length; i++) {
        const r = res.responses[i]!;
        if (r.success) continue;
        const code = r.error?.code;
        if (
          code === "messaging/registration-token-not-registered" ||
          code === "messaging/invalid-registration-token"
        ) {
          await revokeFcmToken(db, uid, tokens[i]!).catch(() => {});
        }
      }
      return res.successCount;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // No app configured yet is a dev-mode condition, not an error. After
      // the first warning we stop logging it on every send.
      if (/default FirebaseApp|No Firebase app/.test(message)) {
        if (this.available) this.logger.warn(`push disabled: ${message}`);
        this.available = false;
        return 0;
      }
      this.logger.error(`push send failed: ${message}`);
      return 0;
    }
  }
}
