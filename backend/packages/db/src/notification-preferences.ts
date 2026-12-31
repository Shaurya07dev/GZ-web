// Per-user notification preferences and FCM device-token registry.
// Audit §8. Lives next to notifications.ts (the in-app inbox) because the
// three channels (email / in-app / push) share the same opt-out model.
//
// Transactional events bypass these preferences — they are safety and
// account hygiene, not marketing. Only the opt-in categories check them.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  userFcmTokensCol,
  userProfileCol,
  type FcmTokenDoc,
  type NotificationPreferences,
  type ProfileDoc,
} from "./collections.ts";
import { DbError } from "./errors.ts";

export class NotificationPrefError extends DbError {}

/** What someone who never opened the settings gets: news and WhatsApp only after they say yes. */
export const DEFAULT_NOTIFICATION_PREFS: Required<NotificationPreferences> = {
  abandonedCart: true,
  marketing: false,
  weeklyDigest: false,
  pushEnabled: true,
  whatsappEnabled: false,
};

export async function readNotificationPreferences(
  db: Firestore,
  userId: string,
): Promise<Required<NotificationPreferences>> {
  const snap = await db.collection(userProfileCol(userId)).doc("data").get();
  const data = snap.data() as (ProfileDoc & Record<string, unknown>) | undefined;
  // Until 25 Dec 2026 choices were saved under a field literally named "notificationPreferences.x". An opt-out made then still counts.
  const early = Object.fromEntries((Object.keys(DEFAULT_NOTIFICATION_PREFS) as (keyof NotificationPreferences)[]).filter((k) => data?.[`notificationPreferences.${k}`] === false).map((k) => [k, false]));
  return { ...DEFAULT_NOTIFICATION_PREFS, ...early, ...(data?.notificationPreferences ?? {}) };
}

export async function updateNotificationPreferences(
  db: Firestore,
  userId: string,
  patch: NotificationPreferences,
): Promise<Required<NotificationPreferences>> {
  const ref = db.collection(userProfileCol(userId)).doc("data");
  // Only write keys that were explicitly passed — a missing key keeps the
  // existing value rather than resetting to the default.
  const sanitized: Record<string, boolean> = {};
  for (const key of Object.keys(DEFAULT_NOTIFICATION_PREFS) as (keyof NotificationPreferences)[]) {
    if (patch[key] !== undefined) sanitized[key] = patch[key];
  }
  if (Object.keys(sanitized).length > 0) {
    // Nested, not "notificationPreferences.x": set() takes a dotted key literally, so nothing used to be saved.
    await ref.set({ notificationPreferences: sanitized }, { merge: true });
  }
  return readNotificationPreferences(db, userId);
}

/** Registers (or refreshes the lastSeenAt of) a device token for push. */
export async function registerFcmToken(
  db: Firestore,
  userId: string,
  input: { token: string; platform: FcmTokenDoc["platform"]; deviceLabel: string | null },
): Promise<void> {
  if (!input.token || input.token.length < 20) {
    throw new NotificationPrefError("FCM token is empty or implausibly short");
  }
  const ref = db
    .collection(userFcmTokensCol(userId))
    .doc(input.token.slice(0, 1500));
  // A phone or browser belongs to whoever signed in on it last. Without this, someone who signed out
  // offline would leave their notifications showing up for the next person.
  const owner = db.collection("fcmTokenOwners").doc(ref.id);
  const previous = ((await owner.get()).data() as { uid: string } | undefined)?.uid;
  if (previous && previous !== userId) await revokeFcmToken(db, previous, input.token);
  if (previous !== userId) await owner.set({ uid: userId });
  const existing = await ref.get();
  if (existing.exists) {
    await ref.update({ lastSeenAt: FieldValue.serverTimestamp() });
    return;
  }
  await ref.set({
    token: input.token,
    platform: input.platform,
    deviceLabel: input.deviceLabel,
    createdAt: FieldValue.serverTimestamp(),
    lastSeenAt: FieldValue.serverTimestamp(),
  });
}

export async function revokeFcmToken(
  db: Firestore,
  userId: string,
  token: string,
): Promise<void> {
  await db.collection(userFcmTokensCol(userId)).doc(token.slice(0, 1500)).delete();
}

export async function listFcmTokens(
  db: Firestore,
  userId: string,
): Promise<string[]> {
  const snap = await db.collection(userFcmTokensCol(userId)).get();
  return snap.docs.map((d) => (d.data() as FcmTokenDoc).token).filter(Boolean);
}
