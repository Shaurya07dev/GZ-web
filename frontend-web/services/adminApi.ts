// The admin console on the real API. adminService delegates the methods
// listed here; the rest of that file is still fixture-backed and shrinks
// as routes land.

import type { Artwork, ArtworkRarity } from "@/types/artwork";
import type { Order } from "@/types/order";
import type { Address } from "@/types/customer";
import type { AdminKpis, AdminUser, AuditLogEntry, GstStatus, KycStatus, QueueView, ReviewStamp, UserRole, UserStatus, WithdrawalRequest } from "@/types/admin";
import { artworkReview } from "@/lib/artwork-review";
import { http, isApiError } from "@/lib/api";
import { paiseToRupees, toAddress, toOrder, type AddressDto, type OrderDto } from "@/lib/api-mappers";
import { toOwnerArtwork, type OwnerArtworkDto } from "@/services/artistArtworkApi";

interface AdminArtworkDto extends OwnerArtworkDto {
  artistEmail: string | null;
  nfcShipmentGateOverrideAt: string | null;
  nfcShipmentGateOverrideReason: string | null;
  nfcShipmentGateOverrideBy: string | null;
  promotedUntil: string | null;
}

const toAdminArtwork = (dto: AdminArtworkDto): Artwork => ({
  ...toOwnerArtwork(dto),
  nfcShipmentGateOverrideAt: dto.nfcShipmentGateOverrideAt,
  nfcShipmentGateOverrideReason: dto.nfcShipmentGateOverrideReason,
  promotedUntil: dto.promotedUntil,
});

interface AdminUserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: UserStatus;
  roleGrants: string[];
  createdAt: string;
  lastLoginAt: string | null;
  pan: string | null;
  gstin: string | null;
  gstStatus: string | null;
  aadhaarStatus: string | null;
  companyName: string | null;
  instagram: string | null;
  website: string | null;
  location: string | null;
  bankAccountMasked: string | null;
  /** IFSC of the payout bank — present only once the artist has filled the
   *  Payout section. */
  ifsc?: string | null;
  /** Payout approval status — separate from KYC. See AdminUser JSDoc. */
  payoutStatus?: "not_submitted" | "submitted" | "approved" | "rejected" | null;
  payoutReviewNote?: string | null;
  externalArtist: boolean;
  galleryzoneRating: number | null;
  /** When Shiprocket first accepted addpickup for this user — stamped
   *  at book time. Null means we haven't registered a pickup for them
   *  yet. */
  shiprocketPickupRegisteredAt?: string | null;
  /** When an admin confirmed Shiprocket's OTP verification (dashboard-
   *  only flow). Null while registered-but-unverified = will cause
   *  PICKUP EXCEPTION on the next shipment attempt. */
  shiprocketPickupVerifiedAt?: string | null;
  /** From ProfileDoc on the artist. Optional because older user docs
   *  were written before the field existed. */
  earningsAbove5L?: boolean;
  /** Advisory only, computed by the API on GET users/:id — the admin
   *  still decides. Always absent on the list endpoint; only the detail
   *  endpoint returns it. */
  earningsAbove5LSuggested?: boolean | null;
  /** GST and KYC queues: the latest admin decision on this person, if any. */
  review?: ReviewStamp | null;
}

interface AdminWithdrawalDto {
  id: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  amountPaise: number;
  bankAccountMasked: string | null;
  walletBalancePaise: number;
  /** Which payable account the payout discharges. Absent on pre-18
   *  Dec 2026 rows — those were all `artist_payable`. The admin UI
   *  splits .in marketplace payouts from .art Oeuvre payouts on this. */
  accountType?:
    | "artist_payable"
    | "aggregator_payable"
    | "customer_wallet"
    | "oeuvre_artist_payable";
  status: WithdrawalRequest["status"];
  requestedAt: string;
  processedAt: string | null;
  processedByName?: string | null;
  /** RazorpayX payout id. Surfaces on automated-payout rows so the
   *  admin can cross-reference with the Razorpay dashboard. */
  providerPayoutId?: string | null;
  /** Bank reference number from a processed payout. Shown in the
   *  dialog + the completed row. */
  providerUtr?: string | null;
  /** RazorpayX failure reason on a failed payout. Shown inline so the
   *  admin knows why without opening the Razorpay dashboard. */
  providerFailureReason?: string | null;
  /** Timestamp of the last RazorpayX API response we persisted. Used
   *  to flag "stuck in processing" rows. */
  providerStatusUpdatedAt?: string | null;
}

// --- Push-payout flow (new 31 Dec 2026) ----------------------------------

export type PayableAccountType =
  | "artist_payable"
  | "aggregator_payable"
  | "oeuvre_artist_payable";

interface PayableBalanceDto {
  userId: string;
  userName: string;
  userRole: UserRole;
  balancePaise: number;
  pendingRequestedPaise: number;
  availablePaise: number;
  deliverablePaise: number;
  hasBankOnFile: boolean;
  bankAccountMasked: string | null;
}

interface PayableBalanceTransactionDto {
  id: string;
  amountPaise: number;
  reason: string;
  relatedOrderId: string | null;
  relatedHoldingId: string | null;
  createdAt: string;
}

export interface PayableBalanceTransaction {
  id: string;
  amountRupees: number;
  /** e.g. "marketplace_settlement", "aggregator_commission",
   *  "oeuvre_resale_royalty" — helpful context for the admin. */
  reason: string;
  relatedOrderId: string | null;
  relatedHoldingId: string | null;
  createdAt: string;
}

export interface PayableBalance {
  userId: string;
  userName: string;
  userRole: UserRole;
  /** Total owed, in rupees (not paise — every other admin UI value is rupees). */
  balanceRupees: number;
  /** Already requested by the user but not yet paid out. Subtract from balance
   *  to get the amount admin can actually push without overdrawing. */
  pendingRequestedRupees: number;
  availableRupees: number;
  /** Rupees that are SAFE to pay now — only earnings from delivered
   *  orders. Non-order entries (commission, royalty, writeoffs)
   *  count immediately. Admin can't push more than this. */
  deliverableRupees: number;
  hasBankOnFile: boolean;
  bankAccountMasked: string | null;
}

interface AdminKpiDto {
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

interface AuditLogDto {
  id: string;
  adminId: string;
  /** Joined on the backend from users/{adminId}.name. Falls back to a short-form
   *  of the uid when the user doc is missing. Was absent on older responses
   *  that only sent the raw adminId — kept optional so a stale API still works. */
  adminName?: string;
  action: string;
  entityType: string;
  entityId: string;
  entityLabel: string | null;
  /** Human name/title for the subject row (users/artworks/orders). Preferred
   *  over the raw entityId. Backend joins it at read time since 19 Nov 2026. */
  subjectLabel?: string;
  detail: unknown;
  createdAt: { _seconds: number } | string;
}

const KYC: Record<string, KycStatus> = { not_submitted: "pending", submitted: "submitted", approved: "approved", rejected: "rejected" };
const GST: Record<string, GstStatus> = { not_submitted: "not_submitted", submitted: "submitted", approved: "approved", rejected: "rejected" };

function toAdminUser(u: AdminUserDto): AdminUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone ?? "",
    role: u.role,
    status: u.status,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
    ...(u.role === "artist" || u.role === "aggregator" ? { kycStatus: KYC[u.aadhaarStatus ?? "not_submitted"] ?? "pending" } : {}),
    ...(u.companyName ? { companyName: u.companyName } : {}),
    pan: u.pan,
    gstin: u.gstin,
    gstStatus: GST[u.gstStatus ?? "not_submitted"] ?? "not_submitted",
    instagramHandle: u.instagram,
    bankAccountMasked: u.bankAccountMasked,
    ifsc: u.ifsc ?? null,
    payoutStatus: u.payoutStatus ?? null,
    payoutReviewNote: u.payoutReviewNote ?? null,
    externalArtist: u.externalArtist,
    galleryzoneRating: u.galleryzoneRating,
    shiprocketPickupRegisteredAt: u.shiprocketPickupRegisteredAt ?? null,
    shiprocketPickupVerifiedAt: u.shiprocketPickupVerifiedAt ?? null,
    earningsAbove5L: u.earningsAbove5L,
    earningsAbove5LSuggested: u.earningsAbove5LSuggested ?? null,
    review: u.review ?? null,
  };
}

function toWithdrawal(w: AdminWithdrawalDto): WithdrawalRequest {
  return {
    id: w.id,
    userId: w.userId,
    userName: w.userName,
    userRole:
      w.userRole === "aggregator"
        ? "aggregator"
        : w.userRole === "oeuvre"
        ? "oeuvre"
        : "artist",
    amount: paiseToRupees(w.amountPaise),
    bankAccountMasked: w.bankAccountMasked ?? "—",
    walletBalance: paiseToRupees(w.walletBalancePaise),
    accountType: w.accountType ?? "artist_payable",
    status: w.status,
    requestedAt: w.requestedAt,
    processedAt: w.processedAt,
    processedByName: w.processedByName ?? null,
    providerPayoutId: w.providerPayoutId ?? null,
    providerUtr: w.providerUtr ?? null,
    providerFailureReason: w.providerFailureReason ?? null,
    providerStatusUpdatedAt: w.providerStatusUpdatedAt ?? null,
  };
}

function toAudit(a: AuditLogDto): AuditLogEntry {
  const createdAt = typeof a.createdAt === "string" ? a.createdAt : new Date(a.createdAt._seconds * 1000).toISOString();
  const detail = a.detail && typeof a.detail === "object" ? (a.detail as Record<string, unknown>) : null;
  return {
    id: a.id,
    // Prefer the backend-joined name; fall back to the raw uid if an older API
    // revision ever responds without it. Showing "xYVwIZKMHrTPF3aiAeYjRRpCU9d2"
    // as the "By" value scared the client on 19 Nov 2026 — joined names now.
    adminName: a.adminName ?? a.adminId,
    action: a.action as AuditLogEntry["action"],
    entityType: a.entityType as AuditLogEntry["entityType"],
    entityId: a.entityId,
    // Same three-tier fallback for the Subject column: joined label from the
    // right collection (users/artworks/orders) > the stored entityLabel >
    // the raw uid as a last resort.
    entityLabel: a.subjectLabel ?? a.entityLabel ?? a.entityId,
    ...(detail && typeof detail.reason === "string" ? { detail: detail.reason } : {}),
    createdAt,
  };
}

const ADMIN_ARTWORK = (id: string) => `/v1/admin/artworks/${encodeURIComponent(id)}`;

export const adminApi = {
  async getKpis(): Promise<AdminKpis> {
    const k = await http.get<AdminKpiDto>("/v1/admin/kpis");
    return {
      gmv: paiseToRupees(k.gmvPaise),
      // Revenue and payout splits need the settlement ledger aggregated; until then they are 0, not invented.
      platformRevenue: 0,
      artistPayouts: 0,
      totalOrders: k.paidOrders,
      activeArtworks: k.liveArtworks,
      totalUsers: k.totalUsers,
      pendingArtworkApprovals: k.pendingApprovalArtworks,
      pendingKyc: k.pendingKyc,
      pendingGst: k.pendingGst,
      pendingWithdrawals: k.pendingWithdrawals,
    };
  },

  async listAllArtworks(): Promise<Artwork[]> {
    const { artworks } = await http.get<{ artworks: AdminArtworkDto[] }>("/v1/admin/artworks");
    return artworks.map(toAdminArtwork);
  },

  async listPendingArtworks(): Promise<Artwork[]> {
    return (await adminApi.listAllArtworks()).filter((a) => a.status === "pending_approval");
  },

  /** Pieces an admin has already approved or rejected. Newest review first. */
  async listReviewedArtworks(): Promise<Artwork[]> {
    const reviewed = (await adminApi.listAllArtworks()).filter((a) => artworkReview(a.statusHistory) !== null);
    return reviewed.sort((a, b) => (artworkReview(b.statusHistory)?.at ?? "").localeCompare(artworkReview(a.statusHistory)?.at ?? ""));
  },

  async getArtwork(id: string): Promise<Artwork | undefined> {
    try {
      return toAdminArtwork(await http.get<AdminArtworkDto>(ADMIN_ARTWORK(id)));
    } catch (error) {
      if (isApiError(error, 404)) return undefined;
      throw error;
    }
  },

  async approveArtwork(id: string, rarity: ArtworkRarity): Promise<{ id: string; status: "marketplace" }> {
    await http.post(`${ADMIN_ARTWORK(id)}/approve`, { rarity });
    return { id, status: "marketplace" };
  },

  async rejectArtwork(id: string, reason: string): Promise<{ id: string; status: "returned"; reason: string }> {
    await http.post(`${ADMIN_ARTWORK(id)}/reject`, { reason });
    return { id, status: "returned", reason };
  },

  async delistArtwork(id: string): Promise<{ id: string; status: "returned" }> {
    await http.post(`${ADMIN_ARTWORK(id)}/delist`);
    return { id, status: "returned" };
  },

  /** Current concurrent-buyer reservation on this artwork, if any. */
  async getArtworkReservation(id: string): Promise<{
    reserved: boolean;
    heldByCustomerId: string | null;
    expiresAt: string | null;
    secondsRemaining: number;
  }> {
    return http.get(`${ADMIN_ARTWORK(id)}/reservation`);
  },

  /** Force-clear a stuck reservation so another collector can checkout. */
  async clearArtworkReservation(id: string): Promise<void> {
    await http.post(`${ADMIN_ARTWORK(id)}/reservation/clear`);
  },

  async setArtworkRarity(id: string, rarity: ArtworkRarity): Promise<Artwork> {
    await http.post(`${ADMIN_ARTWORK(id)}/rarity`, { rarity });
    const artwork = await adminApi.getArtwork(id);
    if (!artwork) throw new Error("Artwork not found");
    return artwork;
  },

  /** Pin (or unpin) an artwork so it floats to the top of the marketplace
   *  grid. Pass an ISO deadline string to pin; pass null to clear. */
  async promoteArtwork(id: string, promotedUntil: string | null): Promise<void> {
    await http.post(`${ADMIN_ARTWORK(id)}/promote`, { promotedUntil });
  },


  async listUsers(role?: UserRole): Promise<AdminUser[]> {
    const { users } = await http.get<{ users: AdminUserDto[] }>("/v1/admin/users", { params: role ? { role } : {} });
    return users.map(toAdminUser);
  },

  async getUser(id: string): Promise<AdminUser | undefined> {
    try {
      return toAdminUser(await http.get<AdminUserDto>(`/v1/admin/users/${encodeURIComponent(id)}`));
    } catch (error) {
      if (isApiError(error, 404)) return undefined;
      throw error;
    }
  },

  async setUserStatus(id: string, status: UserStatus): Promise<{ id: string; status: UserStatus }> {
    await http.patch(`/v1/admin/users/${encodeURIComponent(id)}/status`, { status });
    return { id, status };
  },

  async setUserExternalArtist(id: string, externalArtist: boolean): Promise<{ id: string; externalArtist: boolean }> {
    await http.patch(`/v1/admin/users/${encodeURIComponent(id)}/external-artist`, { externalArtist });
    return { id, externalArtist };
  },

  /**
   * §194-O income-tax TDS threshold flag. Once an artist crosses ₹5L in
   * financial-year sales, India requires GalleryZone withholds 1% at
   * source on subsequent settlements. Admin flips the flag by hand after
   * reading the `earningsAbove5LSuggested` advisory — the suggestion is
   * computed server-side but a human still confirms before any TDS
   * withholding changes.
   */
  async setUserEarningsAbove5L(id: string, value: boolean): Promise<{ id: string; earningsAbove5L: boolean }> {
    await http.patch(`/v1/admin/users/${encodeURIComponent(id)}/earnings-above-5l`, { value });
    return { id, earningsAbove5L: value };
  },

  async setUserGalleryzoneRating(id: string, galleryzoneRating: number | null): Promise<{ id: string; galleryzoneRating: number | null }> {
    await http.patch(`/v1/admin/users/${encodeURIComponent(id)}/gz-rating`, { galleryzoneRating });
    return { id, galleryzoneRating };
  },

  async setUserPickupVerified(id: string, verified: boolean): Promise<{ id: string; verified: boolean; verifiedAt: string | null }> {
    return http.patch<{ id: string; verified: boolean; verifiedAt: string | null }>(
      `/v1/admin/users/${encodeURIComponent(id)}/pickup-verified`,
      { verified },
    );
  },

  async listKycQueue(view: QueueView = "waiting"): Promise<AdminUser[]> {
    const { users } = await http.get<{ users: AdminUserDto[] }>(`/v1/admin/moderation/kyc?state=${view}`);
    return users.map(toAdminUser);
  },

  async listGstQueue(view: QueueView = "waiting"): Promise<AdminUser[]> {
    const { users } = await http.get<{ users: AdminUserDto[] }>(`/v1/admin/moderation/gst?state=${view}`);
    return users.map(toAdminUser);
  },

  async decideKyc(userId: string, decision: "approve" | "reject", reason?: string): Promise<void> {
    await http.post(`/v1/admin/moderation/kyc/${encodeURIComponent(userId)}/${decision}`, reason ? { reason } : {});
  },

  async decideGst(userId: string, decision: "approve" | "reject", reason?: string): Promise<void> {
    await http.post(`/v1/admin/moderation/gst/${encodeURIComponent(userId)}/${decision}`, reason ? { reason } : {});
  },

  async listPayoutQueue(view: QueueView = "waiting"): Promise<AdminUser[]> {
    const { users } = await http.get<{ users: AdminUserDto[] }>(`/v1/admin/moderation/payout?state=${view}`);
    return users.map(toAdminUser);
  },

  async decidePayout(userId: string, decision: "approve" | "reject", reason?: string): Promise<void> {
    await http.post(`/v1/admin/moderation/payout/${encodeURIComponent(userId)}/${decision}`, reason ? { reason } : {});
  },

  async listWithdrawals(): Promise<WithdrawalRequest[]> {
    const { withdrawals } = await http.get<{ withdrawals: AdminWithdrawalDto[] }>("/v1/admin/withdrawals");
    return withdrawals.map(toWithdrawal);
  },

  async approveWithdrawal(id: string): Promise<{ id: string; status: "completed" | "processing" }> {
    // Server returns `{ status }` on automated payouts (RazorpayX
    // response status — queued/processing — so we reflect that back
    // optimistically). Manual-mode responses have no body; the list
    // reload invalidation surfaces the real status either way.
    const res = await http
      .post<{ status?: string } | undefined>(`/v1/admin/withdrawals/${encodeURIComponent(id)}/approve`)
      .catch(() => undefined);
    const raw = (res as { status?: string } | undefined)?.status;
    const next = raw === "processed" ? "completed" : raw === "queued" || raw === "processing" || raw === "pending" ? "processing" : "completed";
    return { id, status: next };
  },

  async rejectWithdrawal(id: string, reason: string): Promise<{ id: string; status: "rejected"; reason: string }> {
    await http.post(`/v1/admin/withdrawals/${encodeURIComponent(id)}/reject`, { reason });
    return { id, status: "rejected", reason };
  },

  async retryWithdrawal(id: string): Promise<{ id: string; status: "pending" }> {
    await http.post(`/v1/admin/withdrawals/${encodeURIComponent(id)}/retry`);
    return { id, status: "pending" };
  },

  // Admin "Push payout" flow — see backend/apps/api/src/withdrawals.controller.ts
  // (AdminPayableBalancesController + AdminPushPayoutController). What the
  // existing listWithdrawals() CAN'T show — users with money owed who
  // never filed a request.
  async listPayableBalances(accountType: PayableAccountType = "artist_payable"): Promise<PayableBalance[]> {
    const { balances } = await http.get<{ balances: PayableBalanceDto[] }>(
      `/v1/admin/payable-balances?accountType=${encodeURIComponent(accountType)}`,
    );
    return balances.map((b) => ({
      userId: b.userId,
      userName: b.userName,
      userRole: b.userRole as UserRole,
      balanceRupees: paiseToRupees(b.balancePaise),
      pendingRequestedRupees: paiseToRupees(b.pendingRequestedPaise),
      availableRupees: paiseToRupees(b.availablePaise),
      deliverableRupees: paiseToRupees(b.deliverablePaise ?? b.availablePaise),
      hasBankOnFile: b.hasBankOnFile,
      bankAccountMasked: b.bankAccountMasked,
    }));
  },

  async getPayableBalanceBankDetails(
    ownerId: string,
  ): Promise<{ accountNumber: string | null; ifsc: string | null; holderName: string | null }> {
    return await http.get(
      `/v1/admin/payable-balances/${encodeURIComponent(ownerId)}/bank-details`,
    );
  },

  async listPayableBalanceTransactions(
    accountType: PayableAccountType,
    ownerId: string,
  ): Promise<PayableBalanceTransaction[]> {
    const { transactions } = await http.get<{ transactions: PayableBalanceTransactionDto[] }>(
      `/v1/admin/payable-balances/${encodeURIComponent(ownerId)}/transactions?accountType=${encodeURIComponent(accountType)}`,
    );
    return transactions.map((t) => ({
      id: t.id,
      amountRupees: paiseToRupees(t.amountPaise),
      reason: t.reason,
      relatedOrderId: t.relatedOrderId,
      relatedHoldingId: t.relatedHoldingId,
      createdAt: t.createdAt,
    }));
  },

  async writeOffPayableBalance(input: {
    ownerId: string;
    accountType: PayableAccountType;
    reason: string;
  }): Promise<{ zeroedRupees: number }> {
    return await http.post<{ zeroedRupees: number }>(
      `/v1/admin/payable-balances/${encodeURIComponent(input.ownerId)}/writeoff`,
      {
        accountType: input.accountType,
        reason: input.reason,
      },
    );
  },

  async pushPayout(input: {
    userId: string;
    accountType: PayableAccountType;
    amountRupees: number;
    reference?: string;
  }): Promise<{ withdrawalId: string }> {
    const { withdrawalId } = await http.post<{ withdrawalId: string; transactionId: string }>(
      "/v1/admin/payouts/push",
      {
        userId: input.userId,
        accountType: input.accountType,
        amountPaise: Math.round(input.amountRupees * 100),
        ...(input.reference ? { reference: input.reference } : {}),
      },
    );
    return { withdrawalId };
  },

  async listOrders(): Promise<Order[]> {
    const orders = await http.get<OrderDto[] | { orders: OrderDto[] }>("/v1/admin/orders");
    const rows = Array.isArray(orders) ? orders : orders.orders;
    return rows.map(toOrder).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getOrder(id: string): Promise<Order | undefined> {
    try {
      return toOrder(await http.get<OrderDto>(`/v1/admin/orders/${encodeURIComponent(id)}`));
    } catch (error) {
      if (isApiError(error, 404)) return undefined;
      throw error;
    }
  },

  async getAddress(id: string): Promise<Address | undefined> {
    try {
      return toAddress(await http.get<AddressDto>(`/v1/admin/addresses/${encodeURIComponent(id)}`));
    } catch (error) {
      if (isApiError(error, 404)) return undefined;
      throw error;
    }
  },

  async listAuditLog(): Promise<AuditLogEntry[]> {
    const rows = await http.get<AuditLogDto[] | { entries: AuditLogDto[] }>("/v1/admin/audit-log");
    return (Array.isArray(rows) ? rows : rows.entries).map(toAudit);
  },

  async listCategories(): Promise<{ id: string; name: string; slug: string; artworkCount: number }[]> {
    const rows = await http.get<{ id: string; name: string; slug: string }[]>("/v1/admin/categories");
    return rows.map((c) => ({ ...c, artworkCount: 0 }));
  },

  async createCategory(name: string): Promise<{ id: string; name: string; slug: string; artworkCount: number }> {
    const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const { id } = await http.post<{ id: string }>("/v1/admin/categories", { name, slug });
    return { id, name, slug, artworkCount: 0 };
  },

  async updateCategory(id: string, name: string): Promise<{ id: string; name: string; slug: string; artworkCount: number }> {
    await http.patch(`/v1/admin/categories/${encodeURIComponent(id)}`, { name });
    const rows = await adminApi.listCategories();
    return rows.find((c) => c.id === id) ?? { id, name, slug: name, artworkCount: 0 };
  },

  async deleteCategory(id: string): Promise<{ id: string }> {
    await http.delete(`/v1/admin/categories/${encodeURIComponent(id)}`);
    return { id };
  },
};
