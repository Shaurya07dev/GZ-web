// Admin console reads — the joined views the moderation queues, people
// table and money screens need. Admin-only by construction: these carry
// artistPricePaise, emails and phone numbers and are never served to a
// non-admin route.

import type { Firestore } from "firebase-admin/firestore";
import type { PricingRates } from "@galleryzone/domain";
import {
  Collections,
  userProfileCol,
  type ArtworkDoc,
  type ProfileDoc,
  type UserDoc,
  type UserRole,
  type WithdrawalRequestDoc,
} from "./collections.ts";
import { getArtistArtwork, type OwnerArtworkView } from "./artist-artworks.ts";
import { getWalletBalance } from "./wallets.ts";
import { getArtworkNfc } from "./nfc.ts";
import { adminNames, loadReviews, type ReviewStamp } from "./reviews.ts";
import { DbError } from "./errors.ts";

export interface AdminArtworkView extends OwnerArtworkView {
  artistEmail: string | null;
  /** When an admin let this piece ship without a locked NFC tag. The reason and who are read for the single-artwork view only. */
  nfcShipmentGateOverrideAt: string | null;
  nfcShipmentGateOverrideReason: string | null;
  nfcShipmentGateOverrideBy: string | null;
  /** Admin pin-to-top deadline. null = not pinned. */
  promotedUntil: string | null;
}

async function withArtist(db: Firestore, view: OwnerArtworkView, artwork: ArtworkDoc, withOverrideNote = false): Promise<AdminArtworkView> {
  const [artistSnap, nfc] = await Promise.all([db.collection(Collections.users).doc(view.artistId).get(), withOverrideNote ? getArtworkNfc(db, view.id) : null]);
  const artist = artistSnap.data() as UserDoc | undefined;
  return {
    ...view,
    artistEmail: artist?.email ?? null,
    nfcShipmentGateOverrideAt: artwork.nfcShipmentGateOverrideAt?.toDate().toISOString() ?? null,
    nfcShipmentGateOverrideReason: nfc?.shipmentGateOverrideReason ?? null,
    nfcShipmentGateOverrideBy: nfc?.shipmentGateOverrideBy ?? null,
    promotedUntil: artwork.promotedUntil?.toDate().toISOString() ?? null,
  };
}

/** One page of an admin list. No limit means everything; `cursor` is the previous page's nextCursor. */
export interface AdminPage {
  limit?: number | undefined;
  cursor?: string | undefined;
}

/** Reads ?limit= and ?cursor= (limit 1 to 200; 50 when only a cursor is given). */
export function adminPage(limit?: string, cursor?: string): AdminPage {
  if (limit === undefined && !cursor) return {};
  return { limit: Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200), cursor };
}

async function readPage(query: FirebaseFirestore.Query, collection: FirebaseFirestore.CollectionReference, { limit, cursor }: AdminPage) {
  if (cursor) {
    const last = cursor.includes("/") ? null : await collection.doc(cursor).get();
    if (!last?.exists) throw new DbError("No such cursor");
    query = query.startAfter(last);
  }
  // One extra row says whether there is a next page.
  const { docs } = await (limit ? query.limit(limit + 1) : query).get();
  if (!limit || docs.length <= limit) return { docs, nextCursor: null };
  return { docs: docs.slice(0, limit), nextCursor: docs[limit - 1]!.id };
}

/** Every artwork, newest first, with the owner view's detail. Filter by status client-side (statuses are few, rows are hundreds). */
export async function listArtworksForAdmin(db: Firestore, rates: PricingRates): Promise<AdminArtworkView[]> {
  return (await pageArtworksForAdmin(db, rates)).artworks;
}

export async function pageArtworksForAdmin(db: Firestore, rates: PricingRates, page: AdminPage = {}): Promise<{ artworks: AdminArtworkView[]; nextCursor: string | null }> {
  const artworks = db.collection(Collections.artworks);
  const { docs, nextCursor } = await readPage(artworks.orderBy("createdAt", "desc"), artworks, page);
  const views = await Promise.all(
    docs.map(async (d) => {
      const artwork = d.data() as ArtworkDoc;
      const view = await getArtistArtwork(db, artwork.artistId, d.id, rates);
      return view ? withArtist(db, view, artwork) : null;
    }),
  );
  return { artworks: views.filter((v): v is AdminArtworkView => v !== null), nextCursor };
}

export async function getArtworkForAdmin(db: Firestore, artworkId: string, rates: PricingRates): Promise<AdminArtworkView | null> {
  const snap = await db.collection(Collections.artworks).doc(artworkId).get();
  if (!snap.exists) return null;
  const artwork = snap.data() as ArtworkDoc;
  const view = await getArtistArtwork(db, artwork.artistId, artworkId, rates);
  return view ? withArtist(db, view, artwork, true) : null;
}

export interface AdminUserView {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: UserDoc["status"];
  roleGrants: string[];
  createdAt: string;
  lastLoginAt: string | null;
  /** Profile facts the console moderates. Null for customers. */
  pan: string | null;
  gstin: string | null;
  gstStatus: string | null;
  aadhaarStatus: string | null;
  companyName: string | null;
  instagram: string | null;
  website: string | null;
  location: string | null;
  bankAccountMasked: string | null;
  /** IFSC of the payout bank, when the artist has entered one. */
  ifsc: string | null;
  /** Payout approval status — separate from KYC. "not_submitted" when the
   *  artist hasn't added bank details yet, "submitted" the moment they do
   *  (auto-flip in profiles.ts), "approved" / "rejected" after an admin
   *  decides. Defaults to null on docs written before the field existed. */
  payoutStatus: string | null;
  payoutReviewNote: string | null;
  /** The §194-O TDS flag an admin has set by hand. */
  earningsAbove5L: boolean;
  /** True for artists who come from an external platform (TR partners). */
  externalArtist: boolean;
  /** GalleryZone's own 0-10 rating of the artist, set by an admin. Null until set. */
  galleryzoneRating: number | null;
  /** When Shiprocket first accepted addpickup for this user's warehouse.
   *  Null means we've never registered. */
  shiprocketPickupRegisteredAt: string | null;
  /** When an admin confirmed the Shiprocket OTP verification for this
   *  user's pickup address. Null means registered-but-unverified, which
   *  WILL cause PICKUP EXCEPTION at courier time. */
  shiprocketPickupVerifiedAt: string | null;
}

async function toAdminUser(db: Firestore, id: string, u: UserDoc): Promise<AdminUserView> {
  const profile = u.role === "customer" ? undefined : ((await db.collection(userProfileCol(id)).doc("data").get()).data() as ProfileDoc | undefined);
  return {
    id,
    name: u.name,
    email: u.email,
    phone: u.phone ?? null,
    role: u.role,
    status: u.status,
    roleGrants: u.roleGrants ?? [],
    createdAt: u.createdAt?.toDate().toISOString() ?? new Date(0).toISOString(),
    lastLoginAt: u.lastLoginAt?.toDate().toISOString() ?? null,
    pan: profile?.pan ?? null,
    gstin: profile?.gstin ?? null,
    gstStatus: profile?.gstStatus ?? null,
    aadhaarStatus: profile?.aadhaarStatus ?? null,
    companyName: profile?.companyName ?? null,
    instagram: profile?.instagram ?? null,
    website: profile?.website ?? null,
    location: profile?.location ?? null,
    bankAccountMasked: profile?.bankAccountMasked ?? null,
    ifsc: profile?.ifsc ?? null,
    payoutStatus: profile?.payoutStatus ?? null,
    payoutReviewNote: profile?.payoutReviewNote ?? null,
    earningsAbove5L: profile?.earningsAbove5L ?? false,
    externalArtist: u.externalArtist ?? false,
    galleryzoneRating: profile?.galleryzoneRating ?? null,
    shiprocketPickupRegisteredAt: profile?.shiprocketPickupRegisteredAt?.toDate().toISOString() ?? null,
    shiprocketPickupVerifiedAt: profile?.shiprocketPickupVerifiedAt?.toDate().toISOString() ?? null,
  };
}

export async function listUsersForAdmin(
  db: Firestore,
  role?: UserRole,
  opts: AdminPage = {},
): Promise<AdminUserView[]> {
  return (await pageUsersForAdmin(db, role, opts)).users;
}

/** Pages run in id order (no extra index); rows within a page are newest first. 100 rows unless a limit says otherwise. */
export async function pageUsersForAdmin(db: Firestore, role?: UserRole, page: AdminPage = {}): Promise<{ users: AdminUserView[]; nextCursor: string | null }> {
  const collection = db.collection(Collections.users);
  const limit = page.limit ?? 100;
  const query = role ? collection.where("role", "==", role) : collection;
  const { docs, nextCursor } = await readPage(query, collection, { cursor: page.cursor, limit: Number.isFinite(limit) ? limit : undefined });
  const users = await Promise.all(docs.map((d) => toAdminUser(db, d.id, d.data() as UserDoc)));
  return { users: users.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), nextCursor };
}

export async function getUserForAdmin(db: Firestore, id: string): Promise<AdminUserView | null> {
  const snap = await db.collection(Collections.users).doc(id).get();
  return snap.exists ? toAdminUser(db, id, snap.data() as UserDoc) : null;
}

export interface AdminWithdrawalView {
  id: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  amountPaise: number;
  bankAccountMasked: string | null;
  walletBalancePaise: number;
  /** Which payable account this request discharges. Admin UIs filter on
   *  this to split the marketplace artist payout queue from the Oeuvre
   *  resale royalty payout queue. Defaults to `artist_payable` on pre-
   *  18 Dec 2026 rows. */
  accountType: "artist_payable" | "aggregator_payable" | "customer_wallet" | "oeuvre_artist_payable";
  status: WithdrawalRequestDoc["status"];
  requestedAt: string;
  processedAt: string | null;
  /** The admin who approved or rejected it. Null while pending and on requests decided before this was recorded. */
  processedByName: string | null;
}

/** All withdrawal requests, pending first then newest. */
export async function listWithdrawalsForAdmin(db: Firestore): Promise<AdminWithdrawalView[]> {
  return (await pageWithdrawalsForAdmin(db)).withdrawals;
}

/** With a limit, pages run newest first; pending rows lead within each page. */
export async function pageWithdrawalsForAdmin(db: Firestore, page: AdminPage = {}): Promise<{ withdrawals: AdminWithdrawalView[]; nextCursor: string | null }> {
  const collection = db.collection(Collections.withdrawalRequests);
  const { docs, nextCursor } = await readPage(page.limit ? collection.orderBy("requestedAt", "desc") : collection, collection, page);
  const rows = await Promise.all(
    docs.map(async (d) => {
      const w = d.data() as WithdrawalRequestDoc;
      // Read the balance against the account this request was filed for.
      // Pre-18 Dec 2026 docs lack accountType — they're all marketplace
      // artist_payable. Oeuvre requests (oeuvre_artist_payable) read
      // their own wallet so the admin sees the right balance for the
      // specific pool this payout would discharge.
      // Narrow to the PAYABLE account types — withdrawalRequests are only
      // ever filed against these (never aggregator_held, which is a hold,
      // not an owed-to-user balance).
      const accountType = (w.accountType ?? "artist_payable") as AdminWithdrawalView["accountType"];
      const [userSnap, profileSnap, balance] = await Promise.all([
        db.collection(Collections.users).doc(w.userId).get(),
        db.collection(userProfileCol(w.userId)).doc("data").get(),
        getWalletBalance(db, accountType, w.userId),
      ]);
      const user = userSnap.data() as UserDoc | undefined;
      const profile = profileSnap.data() as ProfileDoc | undefined;
      return {
        id: d.id,
        userId: w.userId,
        userName: user?.name ?? w.userId,
        userRole: user?.role ?? "artist",
        amountPaise: w.amountPaise,
        bankAccountMasked: profile?.bankAccountMasked ?? null,
        walletBalancePaise: balance.balancePaise,
        accountType,
        status: w.status,
        requestedAt: w.requestedAt?.toDate().toISOString() ?? new Date(0).toISOString(),
        processedAt: w.processedAt?.toDate().toISOString() ?? null,
        processedBy: w.processedBy ?? null,
      };
    }),
  );
  const names = await adminNames(db, rows.map((r) => r.processedBy ?? ""));
  const rank = (s: string) => (s === "pending" ? 0 : 1);
  const withdrawals = rows.map(({ processedBy, ...row }) => ({ ...row, processedByName: processedBy ? (names.get(processedBy) ?? "An admin") : null })).sort((a, b) => rank(a.status) - rank(b.status) || b.requestedAt.localeCompare(a.requestedAt));
  return { withdrawals, nextCursor };
}

/** Everyone who can sit in a review queue: all of them, not one page of users. */
async function listSellers(db: Firestore): Promise<AdminUserView[]> {
  const snap = await db.collection(Collections.users).where("role", "in", ["artist", "aggregator"]).get();
  const users = await Promise.all(snap.docs.map((d) => toAdminUser(db, d.id, d.data() as UserDoc)));
  return users.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export type ModerationUserView = AdminUserView & { review: ReviewStamp | null };

/**
 * The GST, KYC or payout queue with who reviewed each row. "waiting" is what
 * needs a decision; "reviewed" is everyone already approved or rejected. A
 * waiting row can still carry an earlier review (rejected, then submitted
 * again). Payout joined this function on 19 Nov 2026 when the client asked
 * for payout approval to be a distinct admin workflow.
 */
export async function listModerationQueueWithReviews(db: Firestore, kind: "gst" | "kyc" | "payout", state: "waiting" | "reviewed"): Promise<ModerationUserView[]> {
  const users = await listSellers(db);
  const field = kind === "gst" ? "gstStatus" : kind === "kyc" ? "aadhaarStatus" : "payoutStatus";
  const wanted = (status: string | null) => (state === "waiting" ? status === "submitted" : status === "approved" || status === "rejected");
  const rows = users.filter((u) => wanted(u[field] ?? null));
  const reviews = await loadReviews(db, [`${kind}.approved`, `${kind}.rejected`]);
  return rows.map((u) => ({ ...u, review: reviews.get(u.id) ?? null }));
}

/** Artists/aggregators whose GST, KYC or payout is waiting on a decision. */
export async function listModerationQueue(db: Firestore, kind: "gst" | "kyc" | "payout"): Promise<AdminUserView[]> {
  const users = await listSellers(db);
  const field = kind === "gst" ? "gstStatus" : kind === "kyc" ? "aadhaarStatus" : "payoutStatus";
  return users.filter((u) => (u[field] ?? null) === "submitted");
}

export interface AdminKpiView {
  totalUsers: number;
  totalArtworks: number;
  liveArtworks: number;
  pendingApprovalArtworks: number;
  pendingWithdrawals: number;
  pendingGst: number;
  pendingKyc: number;
  totalOrders: number;
  paidOrders: number;
  gmvPaise: number;
}

/** One pass over the projection + a few counts — no per-artwork reads. */
export async function adminKpis(db: Firestore): Promise<AdminKpiView> {
  const [users, artworks, pendingWithdrawals, orders, gst, kyc] = await Promise.all([
    db.collection(Collections.users).count().get(),
    db.collection(Collections.artworks).select("listing.status").get(),
    db.collection(Collections.withdrawalRequests).where("status", "==", "pending").count().get(),
    db.collection(Collections.orders).select("status", "totalPaise").get(),
    listModerationQueue(db, "gst"),
    listModerationQueue(db, "kyc"),
  ]);
  let live = 0;
  let pending = 0;
  for (const d of artworks.docs) {
    const status = (d.data() as { listing?: { status?: string } }).listing?.status;
    if (status === "marketplace") live += 1;
    if (status === "pending_approval") pending += 1;
  }
  const PAID = new Set(["paid", "confirmed", "packed", "transit", "delivered"]);
  let paid = 0;
  let gmv = 0;
  for (const d of orders.docs) {
    const o = d.data() as { status: string; totalPaise: number };
    if (PAID.has(o.status)) {
      paid += 1;
      gmv += o.totalPaise;
    }
  }
  return {
    totalUsers: users.data().count,
    totalArtworks: artworks.size,
    liveArtworks: live,
    pendingApprovalArtworks: pending,
    pendingWithdrawals: pendingWithdrawals.data().count,
    pendingGst: gst.length,
    pendingKyc: kyc.length,
    totalOrders: orders.size,
    paidOrders: paid,
    gmvPaise: gmv,
  };
}
