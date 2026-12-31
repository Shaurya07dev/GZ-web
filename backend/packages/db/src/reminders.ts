// Who is due a reminder: accounts that never finished setting up, and cash
// sales whose payment is due or late. Reads only; the reminder's own key makes
// sure each one goes out once (Emails.deliver).

import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { Collections, userProfileCol, type AggregatorSaleDoc, type ArtworkDoc, type ProfileDoc, type UserDoc } from "./collections.ts";
import { hasSignedCurrentMou } from "./mou.ts";

const DAY_MS = 24 * 60 * 60_000;
const SETUP_FROM_DAYS = 2;
const SETUP_LAST_DAYS = 7;
/** How long a missed sweep can still catch up. */
const GRACE_DAYS = 2;

export type SetupStage = "2d" | "7d";
/** Which reminder an account this old is due, if any. Pure. */
export function setupStageFor(ageMs: number): SetupStage | null {
  const days = ageMs / DAY_MS;
  if (days >= SETUP_FROM_DAYS && days < SETUP_FROM_DAYS + GRACE_DAYS) return "2d";
  if (days >= SETUP_LAST_DAYS && days < SETUP_LAST_DAYS + GRACE_DAYS) return "7d";
  return null;
}

export interface SetupFacts {
  role: string;
  mouSigned: boolean;
  profile: Partial<ProfileDoc>;
  hasWork: boolean;
}
/** The first thing still missing, in the order the person meets it, and where to do it. Null: nothing is. Pure. */
export function nextSetupStep(f: SetupFacts): { step: string; path: string } | null {
  const todo = (status: string | null | undefined) => status !== "submitted" && status !== "approved";
  if (f.role === "artist") {
    if (!f.mouSigned) return { step: "sign the artist agreement", path: "/dashboard/profile" };
    if (todo(f.profile.aadhaarStatus)) return { step: "verify your identity (KYC)", path: "/dashboard/profile" };
    if (!f.profile.bankAccountMasked) return { step: "add the bank account for your payouts", path: "/dashboard/profile" };
    if (!f.hasWork) return { step: "list your first artwork", path: "/dashboard/artworks" };
  }
  if (f.role === "aggregator") {
    if (!f.mouSigned) return { step: "sign the aggregator agreement", path: "/aggregator/profile" };
    if (todo(f.profile.gstStatus)) return { step: "add your GSTIN for verification", path: "/aggregator/profile" };
    if (!f.hasWork) return { step: "reserve your first artwork", path: "/aggregator/inventory" };
  }
  return null;
}

export interface SetupReminder {
  uid: string;
  stage: SetupStage;
  step: string;
  path: string;
}

export async function dueSetupReminders(db: Firestore, now = Date.now()): Promise<SetupReminder[]> {
  const snap = await db
    .collection(Collections.users)
    .where("createdAt", ">=", Timestamp.fromMillis(now - (SETUP_LAST_DAYS + GRACE_DAYS) * DAY_MS))
    .where("createdAt", "<=", Timestamp.fromMillis(now - SETUP_FROM_DAYS * DAY_MS))
    .get();
  const due: SetupReminder[] = [];
  for (const doc of snap.docs) {
    const user = doc.data() as UserDoc;
    const stage = setupStageFor(now - user.createdAt.toMillis());
    const party = user.role === "artist" || user.role === "aggregator" ? user.role : null;
    if (!stage || !party || (user.status !== "active" && user.status !== "pending")) continue;
    const work = party === "artist" ? db.collection(Collections.artworks).where("artistId", "==", doc.id) : db.collection(Collections.aggregatorHoldings).where("aggregatorId", "==", doc.id);
    const [mouSigned, profile, first] = await Promise.all([hasSignedCurrentMou(db, doc.id, party), db.collection(userProfileCol(doc.id)).doc("data").get(), work.limit(1).get()]);
    const next = nextSetupStep({ role: party, mouSigned, profile: (profile.data() ?? {}) as Partial<ProfileDoc>, hasWork: !first.empty });
    if (next) due.push({ uid: doc.id, stage, ...next });
  }
  return due;
}

export interface RemittanceReminder {
  saleId: string;
  aggregatorId: string;
  title: string;
  amountPaise: number;
  dueAt: Date;
  overdue: boolean;
}

/** Cash sales not yet paid in to GalleryZone: due within 2 days, or up to a week late. */
export async function dueRemittanceReminders(db: Firestore, now = Date.now()): Promise<RemittanceReminder[]> {
  const snap = await db
    .collection(Collections.aggregatorSales)
    .where("remitDueAt", ">=", Timestamp.fromMillis(now - 7 * DAY_MS))
    .where("remitDueAt", "<=", Timestamp.fromMillis(now + 2 * DAY_MS))
    .get();
  const due: RemittanceReminder[] = [];
  for (const doc of snap.docs) {
    const sale = doc.data() as AggregatorSaleDoc;
    if (sale.paymentRoute !== "cash_at_premises" || sale.remittedAt || !sale.remitDueAt) continue;
    const [holding, artwork] = await Promise.all([db.collection(Collections.aggregatorHoldings).doc(sale.holdingId).get(), db.collection(Collections.artworks).doc(sale.artworkId).get()]);
    const aggregatorId = (holding.data() as { aggregatorId?: string } | undefined)?.aggregatorId;
    if (!aggregatorId) continue;
    due.push({
      saleId: doc.id,
      aggregatorId,
      title: (artwork.data() as ArtworkDoc | undefined)?.title ?? "an artwork",
      amountPaise: sale.soldPricePaise,
      dueAt: sale.remitDueAt.toDate(),
      overdue: sale.remitDueAt.toMillis() < now,
    });
  }
  return due;
}

const IST_MS = 5.5 * 60 * 60_000;
/** Reminders go out between 10 in the morning and 8 in the evening, India time. Pure. */
export function isDaytimeInIndia(now: number): boolean {
  const hour = new Date(now + IST_MS).getUTCHours();
  return hour >= 10 && hour < 20;
}

/** The digest's week, which turns over on Monday at 10:00 India time. Pure. */
export function digestWeek(now: number): string {
  // 5 January 1970 was a Monday.
  return `w${Math.floor((now + IST_MS - 4 * DAY_MS - 10 * 60 * 60_000) / (7 * DAY_MS))}`;
}

const digestState = (db: Firestore) => db.collection("jobState").doc("weekly-digest");
const DIGEST_PIECES = 5;

export interface Digest {
  week: string;
  total: number;
  pieces: Array<{ title: string; artist: string }>;
  uids: string[];
  /** Call once everyone has been written to. */
  done: () => Promise<void>;
}

/**
 * This week's digest, or null when it has gone out already. "New" means live now
 * and not live last time, so a piece that waited a month for approval still counts.
 */
export async function dueWeeklyDigest(db: Firestore, now = Date.now()): Promise<Digest | null> {
  const week = digestWeek(now);
  const last = (await digestState(db).get()).data() as { week: string; liveIds: string[] } | undefined;
  if (last?.week === week) return null;
  const live = await db.collection(Collections.artworks).where("listing.onMarketplace", "==", true).get();
  const known = new Set(last?.liveIds ?? live.docs.map((d) => d.id));
  const fresh = live.docs.filter((d) => !known.has(d.id)).map((d) => d.data() as ArtworkDoc);
  const uids: string[] = [];
  if (fresh.length) {
    // ponytail: reads every account's settings once a week; a collection-group index on weeklyDigest replaces it past ~50,000 accounts.
    const users = await db.collection(Collections.users).where("status", "==", "active").select().get();
    for (let i = 0; i < users.docs.length; i += 200) {
      const page = users.docs.slice(i, i + 200);
      const profiles = await db.getAll(...page.map((u) => db.collection(userProfileCol(u.id)).doc("data")));
      profiles.forEach((p, n) => {
        if ((p.data() as Partial<ProfileDoc> | undefined)?.notificationPreferences?.weeklyDigest === true) uids.push(page[n]!.id);
      });
    }
  }
  return {
    week,
    total: fresh.length,
    pieces: fresh.slice(0, DIGEST_PIECES).map((a) => ({ title: a.title, artist: a.listing?.artistName ?? "GalleryZone artist" })),
    uids,
    done: async () => void (await digestState(db).set({ week, liveIds: live.docs.map((d) => d.id) })),
  };
}
