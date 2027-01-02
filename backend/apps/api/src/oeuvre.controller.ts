// Oeuvre (self-custody collector platform, galleryzone.art) — Phase 2.
// See docs/OEUVRE_PLAN.md for the product spec; phase-1 foundation
// (role enum, doc shapes, enable endpoint) is in c994d83.
//
// Routes:
//   POST   /v2/oeuvre/enable                               any signed-in — add oeuvre to roles[]
//   GET    /v2/oeuvre/me                                   oeuvre — profile + quick stats
//   GET    /v2/oeuvre/artworks                             oeuvre — my collection
//   POST   /v2/oeuvre/artworks                             oeuvre — create artwork
//   GET    /v2/oeuvre/artworks/:id                         oeuvre (owner) — detail
//   PATCH  /v2/oeuvre/artworks/:id                         oeuvre (owner) — edit (refused once NFC linked)
//   DELETE /v2/oeuvre/artworks/:id                         oeuvre (owner) — only when NFC unlinked
//   POST   /v2/oeuvre/artworks/:id/photos/upload-url       oeuvre (owner) — presigned PUT
//   POST   /v2/oeuvre/artworks/:id/photos/confirm          oeuvre (owner) — append path after PUT
//   POST   /v2/oeuvre/artworks/:id/nfc/link                oeuvre (owner) — write tag UID
//   POST   /v2/oeuvre/artworks/:id/nfc/lock                oeuvre (owner) — final lock
//   POST   /v2/oeuvre/transfers                            oeuvre (owner) — initiate
//   GET    /v2/oeuvre/transfers                            oeuvre — mine (both directions)
//   POST   /v2/oeuvre/transfers/:id/accept                 oeuvre (recipient) — accept
//   POST   /v2/oeuvre/transfers/:id/reject                 oeuvre (recipient) — reject
//   POST   /v2/oeuvre/transfers/:id/cancel                 oeuvre (sender) — cancel
//   GET    /v1/verify/oeuvre/:passportId                   public — the scan-to-view passport

import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Inject, Logger, NotFoundException, Param, Patch, Post, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { loadActiveRates } from "@galleryzone/config";
import { IllegalTransitionError } from "@galleryzone/domain";
import {
  Collections,
  OeuvreError,
  acceptOeuvreTransfer,
  appendOeuvrePhoto,
  cancelOeuvreTransfer,
  createOeuvreArtwork,
  deleteOeuvreArtwork,
  getMyOeuvreArtwork,
  initiateOeuvreTransfer,
  linkOeuvreNfc,
  linkPendingOeuvreTransfersToNewUser,
  listMyOeuvreArtworks,
  listMyOeuvreTransfers,
  lockOeuvreNfc,
  FirestoreRateConfigStore,
  getWalletBalance,
  listWithdrawalRequests,
  getOrCreateOeuvreRegistrationInvoice,
  getOrCreateOeuvreTransferFeeInvoice,
  markOeuvreFeePaid,
  markOeuvreTransferFeePaid,
  OeuvreInvoiceError,
  OeuvreTransferInvoiceError,
  oeuvreArtFormValues,
  readOeuvrePassport,
  recordOeuvreFeeOrder,
  recordOeuvreTransferFeeOrder,
  requestWithdrawal,
  WithdrawalError,
  rejectOeuvreTransfer,
  submitOeuvreArtworkForReview,
  updateOeuvreArtwork,
  type Db,
  type OeuvreArtworkDoc,
  type OeuvreTransferDoc,
  type UserDoc,
  type UserRole,
} from "@galleryzone/db";
import { Public, Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB, ENV } from "./db.module.ts";
import type { AppEnv } from "@galleryzone/config";
import { renderOeuvreRegistrationInvoicePdf } from "./oeuvre-registration-invoice-pdf.ts";
import { renderOeuvreTransferFeeInvoicePdf } from "./oeuvre-transfer-fee-invoice-pdf.ts";
import { Emails } from "./mail/emails.ts";
import { Razorpay } from "./payments/razorpay.ts";
import { Storage } from "./storage.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

// --- Schemas ------------------------------------------------------------

const createArtworkSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000).default(""),
    artForm: z.enum(oeuvreArtFormValues),
    medium: z.string().trim().max(160).default(""),
    // Added 26 Dec 2026 (client bug report): the .art Oeuvre upload form
    // needs the same "type of artwork" dropdown the .in Add Artwork form
    // has (e.g. "Rajasthan: Phad Painting" / "Ukiyo-e"). Optional +
    // nullable so pre-existing docs without this field round-trip
    // unchanged — only new uploads carry a value.
    artworkType: z.string().trim().max(240).nullable().optional(),
    dimensions: z.string().trim().max(120).default(""),
    artistName: z.string().trim().max(160).default(""),
    yearCreated: z.number().int().min(-5000).max(2100).nullable().optional(),
    acquiredNote: z.string().trim().max(240).nullable().optional(),
    weightKg: z.number().positive().max(500).nullable().optional(),
    // Paise. Optional — artist can save a draft without pricing it
    // yet. Upper bound 10 crore (in paise) catches an accidental
    // extra zero without refusing a legitimate masterpiece.
    pricePaise: z.number().int().nonnegative().max(100_000_000_00).nullable().optional(),
  })
  .strict();
type CreateArtworkBody = z.infer<typeof createArtworkSchema>;

const updateArtworkSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    artForm: z.enum(oeuvreArtFormValues).optional(),
    medium: z.string().trim().max(160).optional(),
    artworkType: z.string().trim().max(240).nullable().optional(),
    dimensions: z.string().trim().max(120).optional(),
    artistName: z.string().trim().max(160).optional(),
    yearCreated: z.number().int().min(-5000).max(2100).nullable().optional(),
    acquiredNote: z.string().trim().max(240).nullable().optional(),
    weightKg: z.number().positive().max(500).nullable().optional(),
    // Paise. Optional — artist can save a draft without pricing it
    // yet. Upper bound 10 crore (in paise) catches an accidental
    // extra zero without refusing a legitimate masterpiece.
    pricePaise: z.number().int().nonnegative().max(100_000_000_00).nullable().optional(),
  })
  .strict();
type UpdateArtworkBody = z.infer<typeof updateArtworkSchema>;

const uploadUrlSchema = z
  .object({
    contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    contentLength: z.number().int().positive().max(10 * 1024 * 1024),
  })
  .strict();
type UploadUrlBody = z.infer<typeof uploadUrlSchema>;

const confirmPhotoSchema = z
  .object({
    key: z.string().min(1).max(300).regex(/^oeuvre\/[^/]+\/[^/]+\.(jpg|jpeg|png|webp)$/),
  })
  .strict();
type ConfirmPhotoBody = z.infer<typeof confirmPhotoSchema>;

const nfcLinkSchema = z.object({ tagUid: z.string().trim().min(8).max(64) }).strict();
type NfcLinkBody = z.infer<typeof nfcLinkSchema>;

const transferInitiateSchema = z
  .object({
    artworkId: z.string().min(1),
    toEmail: z.string().trim().email().nullable().optional(),
    toPhone: z.string().trim().regex(/^\+?[0-9]{10,15}$/).nullable().optional(),
    // Resale price in paise — min 1 (zero is a gift, which doesn't
    // flow through this endpoint today). Max is 10 crore paise (= 10 lakh
    // rupees) for sanity; Razorpay itself caps single orders at 15 crore
    // paise so we're well under. A higher-value piece needs a manual
    // process anyway (TDS + GST compliance beyond Oeuvre's scope).
    givingPricePaise: z.number().int().min(1).max(10_000_000_00),
  })
  .strict()
  .refine((v) => !!v.toEmail || !!v.toPhone, {
    message: "Provide the recipient's email or phone",
    path: ["toEmail"],
  });
type TransferInitiateBody = z.infer<typeof transferInitiateSchema>;

const transferRejectSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
type TransferRejectBody = z.infer<typeof transferRejectSchema>;

const verifyFeeSchema = z
  .object({
    razorpayOrderId: z.string().min(5).max(100),
    razorpayPaymentId: z.string().min(5).max(100),
    razorpaySignature: z.string().min(16).max(256),
  })
  .strict();
type VerifyFeeBody = z.infer<typeof verifyFeeSchema>;

// --- Helpers ------------------------------------------------------------

/** Confirms this user has oeuvre in their role list (primary role OR
 *  roles[] after /v2/oeuvre/enable). Uses the raw users doc because
 *  RolesGuard trusts `role` alone and can't see the roles[] array. */
async function requireOeuvreRole(db: Db, uid: string): Promise<UserDoc> {
  const snap = await db.collection(Collections.users).doc(uid).get();
  if (!snap.exists) {
    throw new BadRequestException({ type: "about:blank", title: "User profile missing", status: 400, code: "no_profile" });
  }
  const user = snap.data() as UserDoc;
  const roles = user.roles ?? [user.role];
  if (!roles.includes("oeuvre")) {
    throw new BadRequestException({
      type: "about:blank",
      title: "You need to enable Oeuvre on this account first",
      status: 400,
      code: "oeuvre_not_enabled",
    });
  }
  return user;
}

function rethrow(error: unknown): never {
  if (error instanceof OeuvreError) {
    if (error.message.startsWith("No ")) {
      throw new NotFoundException({ type: "about:blank", title: error.message, status: 404, code: "not_found" });
    }
    throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "oeuvre_conflict" });
  }
  throw error;
}

/** GCS key under a per-user folder. Random suffix so each PUT lands
 *  in its own spot. Audit-friendly: a KYC-style private object. */
function photoKey(userId: string, contentType: string): string {
  const ext = contentType === "image/jpeg" ? "jpg" : contentType === "image/png" ? "png" : "webp";
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `oeuvre/${userId}/${nonce}.${ext}`;
}

// --- Controller ---------------------------------------------------------

@Controller()
export class OeuvreController {
  private readonly logger = new Logger(OeuvreController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: AppEnv,
    private readonly storage: Storage,
    private readonly emails: Emails,
    private readonly razorpay: Razorpay,
  ) {}

  // Fee amounts — owner directive 16 Dec 2026:
  //   India (INR):  ₹100 + 18% GST = ₹118
  //   RoW   (USD):  $5 (billed in INR equivalent; Razorpay settles in INR)
  private static readonly FEE_INR_PAISE = 11800; // ₹118.00
  private static readonly FEE_USD_IN_INR_PAISE = 42500; // ~$5 at 85 INR/USD

  /** Owner's billing region. The India fee applies when the user was
   *  signed up with an Indian phone number (+91) OR explicitly chose
   *  the INR path; everyone else gets the RoW price. Default India. */
  private feeForUser(user: UserDoc): { amountPaise: number; currency: "INR" | "USD" } {
    const phone = user.phone ?? "";
    const isIndia = phone.startsWith("+91") || phone.startsWith("91") || !phone.startsWith("+");
    if (isIndia) return { amountPaise: OeuvreController.FEE_INR_PAISE, currency: "INR" };
    return { amountPaise: OeuvreController.FEE_USD_IN_INR_PAISE, currency: "USD" };
  }

  // --- Opt-in ----------------------------------------------------------

  // Owner directive 1 Jan 2027: "Oeuvre is only for artists". Collectors
  // and aggregators may still RECEIVE pieces via ownership transfer
  // (that's how a buyer's portfolio gets populated), but they can't
  // register their own pieces / tag NFC / initiate from the Oeuvre
  // portal. The gate lives here on enable() — a non-artist call to
  // opt-in is refused with a 403, and downstream create/tag/transfer
  // endpoints continue to gate on "oeuvre" being present in roles[].
  @Roles("customer", "artist", "aggregator", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/enable")
  async enable(@Req() req: AuthenticatedRequest): Promise<{ roles: UserRole[]; alreadyEnabled: boolean }> {
    const ref = this.db.collection(Collections.users).doc(req.authUser.uid);
    const result = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const user = snap.data() as UserDoc | undefined;
      if (!user) throw new Error(`enable: user ${req.authUser.uid} has no Firestore profile`);
      // Admin can enable on their own account for testing; everyone
      // else must be an artist. Aggregators and customers are
      // explicitly refused (client 1 Jan 2027).
      if (user.role !== "artist" && user.role !== "admin" && user.role !== "oeuvre") {
        throw new OeuvreError(
          "Oeuvre is for artists only. Ask your artist account to register pieces — transfers will land in your portfolio automatically.",
        );
      }
      const existing = user.roles ?? [user.role];
      if (existing.includes("oeuvre")) {
        return { roles: existing, alreadyEnabled: true };
      }
      const roles: UserRole[] = [...existing, "oeuvre"];
      tx.update(ref, { roles });
      tx.create(this.db.collection(Collections.auditLog).doc(), {
        adminId: req.authUser.uid,
        action: "oeuvre.enabled",
        entityType: "user",
        entityId: req.authUser.uid,
        entityLabel: null,
        detail: { previousRoles: existing },
        createdAt: new Date(),
      });
      return { roles, alreadyEnabled: false };
    });
    // Welcome email on first enable only. Idempotency key includes uid,
    // so even if the client re-fires enable() mail dedupes correctly.
    if (!result.alreadyEnabled) {
      void this.emails.oeuvreEnabled({ uid: req.authUser.uid }).catch(this.emails.swallow("oeuvre enabled mail"));
    }
    // Invite auto-match: if someone transferred a piece to this user's
    // email before they had an account, link those pending transfers now
    // so the dashboard shows the "Review" banner on first load. Safe to
    // run on every enable() because it's idempotent (filters to transfers
    // with toUserId == null).
    const userSnap = await this.db.collection(Collections.users).doc(req.authUser.uid).get();
    const user = userSnap.data() as UserDoc | undefined;
    if (user?.email) {
      void linkPendingOeuvreTransfersToNewUser(this.db, req.authUser.uid, user.email).catch(
        (error) => this.logger.warn(`oeuvre invite auto-match failed for ${req.authUser.uid}: ${String(error)}`),
      );
    }
    return result;
  }

  // --- Profile / dashboard --------------------------------------------

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/me")
  async me(@Req() req: AuthenticatedRequest): Promise<{
    uid: string;
    displayName: string;
    email: string;
    roles: UserRole[];
    stats: { artworkCount: number; pendingTransfers: number };
  }> {
    const user = await requireOeuvreRole(this.db, req.authUser.uid);
    const [artworks, transfers] = await Promise.all([
      listMyOeuvreArtworks(this.db, req.authUser.uid),
      listMyOeuvreTransfers(this.db, req.authUser.uid),
    ]);
    return {
      uid: req.authUser.uid,
      displayName: user.name,
      email: user.email,
      roles: user.roles ?? [user.role],
      stats: {
        artworkCount: artworks.length,
        pendingTransfers: transfers.filter((t) => t.status === "pending").length,
      },
    };
  }

  // --- Artworks CRUD --------------------------------------------------

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/artworks")
  async listArtworks(@Req() req: AuthenticatedRequest) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    return { artworks: await listMyOeuvreArtworks(this.db, req.authUser.uid) };
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(201)
  @Post("v2/oeuvre/artworks")
  async createArtwork(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createArtworkSchema)) body: CreateArtworkBody,
  ): Promise<{ artworkId: string; passportId: string }> {
    // NOTE on pricing — per product decision 16 Dec 2026, artwork
    // registration carries a fee (₹100 + 18% GST India / $5 RoW). The
    // payment flow lives in payments.controller.ts as a separate
    // Razorpay intent + verify pair, keyed on the passportId stamped
    // here. For Phase 2 the fee enforcement will be added in a
    // follow-up commit once the frontend is ready to collect it;
    // for now creation is free so the end-to-end flow is testable.
    const user = await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      return await createOeuvreArtwork(this.db, {
        ownerId: req.authUser.uid,
        ownerDisplayName: user.name,
        title: body.title,
        description: body.description,
        artForm: body.artForm,
        medium: body.medium,
        artworkType: body.artworkType ?? null,
        dimensions: body.dimensions,
        artistName: body.artistName,
        yearCreated: body.yearCreated ?? null,
        acquiredNote: body.acquiredNote ?? null,
        weightKg: body.weightKg ?? null,
        pricePaise: body.pricePaise ?? null,
      });
    } catch (error) {
      rethrow(error);
    }
  }

  /** Start a Razorpay payment for the artwork's registration fee.
   *  Returns the gateway order id + key id + amount so the browser can
   *  open checkout. Idempotent: calling twice on an unpaid piece
   *  returns the SAME order so a resumed checkout settles correctly. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/artworks/:id/fee/intent")
  async createFeeIntent(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
  ): Promise<{
    razorpayOrderId: string;
    razorpayKeyId: string;
    amountPaise: number;
    currency: "INR" | "USD";
    displayAmount: string;
  }> {
    const user = await requireOeuvreRole(this.db, req.authUser.uid);
    const snap = await this.db.collection(Collections.oeuvreArtworks).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No artwork ${id}`, status: 404, code: "not_found" });
    }
    const art = snap.data() as OeuvreArtworkDoc;
    if (art.ownerId !== req.authUser.uid) {
      throw new BadRequestException({ type: "about:blank", title: "This artwork isn't yours", status: 400, code: "not_owner" });
    }
    if ((art.feeStatus ?? "unpaid") === "paid") {
      throw new ConflictException({ type: "about:blank", title: "Fee already paid", status: 409, code: "fee_already_paid" });
    }

    const keyId = this.razorpay.keyId;
    if (!keyId) {
      throw new BadRequestException({ type: "about:blank", title: "Payments are not configured", status: 503, code: "payments_unavailable" });
    }
    const { amountPaise, currency } = this.feeForUser(user);

    // Idempotent resume: reuse the existing order id if one is still on file
    // (artwork doc holds it until paid). Razorpay orders expire after 15 days
    // of inactivity; on expiry just create a fresh one.
    let razorpayOrderId = art.feeRazorpayOrderId;
    let needsNew = !razorpayOrderId;
    if (razorpayOrderId) {
      try {
        const existing = await this.razorpay.fetchOrder(razorpayOrderId);
        if (existing.status === "paid" || existing.amount !== amountPaise) needsNew = true;
      } catch {
        needsNew = true;
      }
    }
    if (needsNew) {
      const gateway = await this.razorpay.createOeuvreRegistrationFeeOrder({
        artworkId: id,
        amountPaise,
        ownerId: req.authUser.uid,
        currency,
      });
      razorpayOrderId = gateway.id;
      try {
        await recordOeuvreFeeOrder(this.db, id, req.authUser.uid, razorpayOrderId, amountPaise, currency);
      } catch (error) {
        rethrow(error);
      }
    }

    const displayAmount = currency === "INR"
      ? `₹${(amountPaise / 100).toFixed(2)}`
      : `$${(amountPaise / 100 / 85).toFixed(2)} (billed in INR)`;

    return { razorpayOrderId: razorpayOrderId!, razorpayKeyId: keyId, amountPaise, currency, displayAmount };
  }

  /** After checkout returns, verify the capture with Razorpay and mark
   *  the fee paid on our side. Also verify the checkout signature so a
   *  crafted callback can't claim a paid fee that didn't settle. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/artworks/:id/fee/verify")
  async verifyFee(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(verifyFeeSchema)) body: VerifyFeeBody,
  ): Promise<{ paid: true; feePaidAt: string }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const snap = await this.db.collection(Collections.oeuvreArtworks).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No artwork ${id}`, status: 404, code: "not_found" });
    }
    const art = snap.data() as OeuvreArtworkDoc;
    if (art.ownerId !== req.authUser.uid) {
      throw new BadRequestException({ type: "about:blank", title: "This artwork isn't yours", status: 400, code: "not_owner" });
    }
    if ((art.feeStatus ?? "unpaid") === "paid") {
      return { paid: true, feePaidAt: art.feePaidAt?.toDate().toISOString() ?? new Date().toISOString() };
    }
    if (!art.feeRazorpayOrderId || art.feeRazorpayOrderId !== body.razorpayOrderId) {
      throw new BadRequestException({ type: "about:blank", title: "Order id doesn't match our record", status: 400, code: "bad_order" });
    }
    // Server-side check: re-read from Razorpay and look for a captured
    // payment. Nothing the browser says can mark the fee paid alone.
    const gateway = await this.razorpay.fetchOrder(body.razorpayOrderId);
    if (gateway.amount !== art.feeAmountPaise) {
      throw new BadRequestException({ type: "about:blank", title: "Amount mismatch", status: 400, code: "amount_mismatch" });
    }
    const payments = await this.razorpay.fetchPayments(body.razorpayOrderId);
    const captured = payments.find((p) => p.status === "captured");
    if (!captured) {
      throw new BadRequestException({ type: "about:blank", title: "No captured payment for this order yet", status: 400, code: "no_capture" });
    }
    try {
      await markOeuvreFeePaid(this.db, id, captured.id);
    } catch (error) {
      rethrow(error);
    }
    const fresh = (await this.db.collection(Collections.oeuvreArtworks).doc(id).get()).data() as OeuvreArtworkDoc;
    return { paid: true, feePaidAt: fresh.feePaidAt?.toDate().toISOString() ?? new Date().toISOString() };
  }

  /** Tax invoice PDF for a paid registration fee. Stamped on first
   *  download (idempotent — every subsequent download re-renders the
   *  same snapshot). Only the piece's owner or an admin can download.
   *  404 if no fee has been paid (avoids confirming the artwork's
   *  existence to strangers). */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/artworks/:id/fee-invoice.pdf")
  @Header("Content-Type", "application/pdf")
  async downloadFeeInvoice(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Res() res: Response,
  ): Promise<void> {
    const snap = await this.db.collection(Collections.oeuvreArtworks).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    const art = snap.data() as OeuvreArtworkDoc;
    const isAdmin = req.authUser.grants.includes("platform_admin");
    if (!isAdmin && art.ownerId !== req.authUser.uid) {
      // 404, not 403 — same owner-boundary reasoning as the marketplace
      // invoice endpoint.
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    if (art.feeStatus !== "paid") {
      throw new ConflictException({
        type: "about:blank",
        title: "Registration fee hasn't been paid yet",
        status: 409,
        code: "fee_unpaid",
      });
    }

    try {
      const invoice = await getOrCreateOeuvreRegistrationInvoice(this.db, {
        artworkId: id,
        seller: {
          ...this.env.invoiceSeller,
          cin: this.env.invoiceSeller.cin ?? null,
        },
      });
      // Same overlay pattern as the marketplace invoice download: the
      // seller identity is re-read from env at render time so a corrected
      // GSTIN / address propagates to already-stamped invoices on next
      // download. Everything else about the snapshot stays frozen.
      const forRender = {
        ...invoice,
        seller: {
          ...invoice.seller,
          legalName: this.env.invoiceSeller.legalName,
          addressLine1: this.env.invoiceSeller.addressLine1,
          addressLine2: this.env.invoiceSeller.addressLine2,
          city: this.env.invoiceSeller.city,
          state: this.env.invoiceSeller.state,
          pincode: this.env.invoiceSeller.pincode,
          gstin: this.env.invoiceSeller.gstin,
          stateCode: this.env.invoiceSeller.stateCode,
          cin: this.env.invoiceSeller.cin ?? invoice.seller.cin,
        },
      };

      const pdf = await renderOeuvreRegistrationInvoicePdf(forRender);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="oeuvre-registration-${invoice.number}.pdf"`,
      );
      res.setHeader("Content-Length", String(pdf.byteLength));
      res.end(pdf);
    } catch (error) {
      if (error instanceof OeuvreInvoiceError) {
        throw new ConflictException({
          type: "about:blank",
          title: error.message,
          status: 409,
          code: "invoice_unavailable",
        });
      }
      throw error;
    }
  }

  /** Resale transfer-fee tax invoice PDF. Same stamp-on-first-download
   *  + immutable snapshot pattern as the registration-fee invoice.
   *  Only the sender (the user who paid) or admin can download. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/transfers/:id/fee-invoice.pdf")
  @Header("Content-Type", "application/pdf")
  async downloadTransferFeeInvoice(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Res() res: Response,
  ): Promise<void> {
    const snap = await this.db.collection(Collections.oeuvreTransfers).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    const transfer = snap.data() as OeuvreTransferDoc;
    const isAdmin = req.authUser.grants.includes("platform_admin");
    if (!isAdmin && transfer.fromUserId !== req.authUser.uid) {
      // 404 not 403 — don't confirm the id belongs to someone else.
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    if (transfer.feeStatus !== "paid") {
      throw new ConflictException({
        type: "about:blank",
        title: "Transfer fee hasn't been paid yet",
        status: 409,
        code: "fee_unpaid",
      });
    }
    try {
      const invoice = await getOrCreateOeuvreTransferFeeInvoice(this.db, {
        transferId: id,
        seller: { ...this.env.invoiceSeller, cin: this.env.invoiceSeller.cin ?? null },
      });
      const forRender = {
        ...invoice,
        seller: {
          ...invoice.seller,
          legalName: this.env.invoiceSeller.legalName,
          addressLine1: this.env.invoiceSeller.addressLine1,
          addressLine2: this.env.invoiceSeller.addressLine2,
          city: this.env.invoiceSeller.city,
          state: this.env.invoiceSeller.state,
          pincode: this.env.invoiceSeller.pincode,
          gstin: this.env.invoiceSeller.gstin,
          stateCode: this.env.invoiceSeller.stateCode,
          cin: this.env.invoiceSeller.cin ?? invoice.seller.cin,
        },
      };
      const pdf = await renderOeuvreTransferFeeInvoicePdf(forRender);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="oeuvre-transfer-${invoice.number}.pdf"`,
      );
      res.setHeader("Content-Length", String(pdf.byteLength));
      res.end(pdf);
    } catch (error) {
      if (error instanceof OeuvreTransferInvoiceError) {
        throw new ConflictException({
          type: "about:blank",
          title: error.message,
          status: 409,
          code: "invoice_unavailable",
        });
      }
      throw error;
    }
  }

  /** Owner submits a draft (or rejected) piece for admin review.
   *  NFC link + public passport reveal gate on this transition. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/artworks/:id/submit-for-review")
  async submitForReview(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await submitOeuvreArtworkForReview(this.db, id, req.authUser.uid);
      void this.emails
        .oeuvreSubmittedForReview({ artworkId: id })
        .catch(this.emails.swallow("oeuvre submitted mail"));
      return await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/artworks/:id")
  async getArtwork(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const artwork = await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    if (!artwork) {
      throw new NotFoundException({ type: "about:blank", title: `No artwork ${id}`, status: 404, code: "not_found" });
    }
    return artwork;
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Patch("v2/oeuvre/artworks/:id")
  async updateArtwork(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateArtworkSchema)) body: UpdateArtworkBody,
  ) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await updateOeuvreArtwork(this.db, id, req.authUser.uid, body);
      return await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(204)
  @Delete("v2/oeuvre/artworks/:id")
  async deleteArtwork(@Req() req: AuthenticatedRequest, @Param("id") id: string): Promise<void> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await deleteOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  // --- Photos ---------------------------------------------------------

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Post("v2/oeuvre/artworks/:id/photos/upload-url")
  async photoUploadUrl(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(uploadUrlSchema)) body: UploadUrlBody,
  ): Promise<{ key: string; uploadUrl: string; expiresInSeconds: number; method: "PUT"; headers: Record<string, string> }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const artwork = await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    if (!artwork) throw new NotFoundException({ type: "about:blank", title: `No artwork ${id}`, status: 404, code: "not_found" });
    const key = photoKey(req.authUser.uid, body.contentType);
    const uploadUrl = await this.storage.presignUpload(key, body.contentType, body.contentLength);
    return {
      key,
      uploadUrl,
      expiresInSeconds: 600,
      method: "PUT",
      headers: { "Content-Type": body.contentType },
    };
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Post("v2/oeuvre/artworks/:id/photos/confirm")
  async confirmPhoto(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(confirmPhotoSchema)) body: ConfirmPhotoBody,
  ) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    // Key starts with `oeuvre/{userId}/...` — refuse keys outside
    // this user's own folder to stop a crafted body claiming someone
    // else's photo.
    if (!body.key.startsWith(`oeuvre/${req.authUser.uid}/`)) {
      throw new BadRequestException({ type: "about:blank", title: "Key doesn't belong to this user", status: 400, code: "invalid_key" });
    }
    try {
      await appendOeuvrePhoto(this.db, id, req.authUser.uid, body.key);
      return await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  // --- NFC ------------------------------------------------------------

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Post("v2/oeuvre/artworks/:id/nfc/link")
  async linkNfc(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(nfcLinkSchema)) body: NfcLinkBody,
  ) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await linkOeuvreNfc(this.db, id, req.authUser.uid, body.tagUid);
      return await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Post("v2/oeuvre/artworks/:id/nfc/lock")
  async lockNfc(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await lockOeuvreNfc(this.db, id, req.authUser.uid);
      return await getMyOeuvreArtwork(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
  }

  // --- Transfers ------------------------------------------------------

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/transfers")
  async listTransfers(@Req() req: AuthenticatedRequest) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    return { transfers: await listMyOeuvreTransfers(this.db, req.authUser.uid) };
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(201)
  @Post("v2/oeuvre/transfers")
  async initiateTransfer(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(transferInitiateSchema)) body: TransferInitiateBody,
  ) {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      const result = await initiateOeuvreTransfer(this.db, {
        artworkId: body.artworkId,
        fromUserId: req.authUser.uid,
        toEmail: body.toEmail ?? null,
        toPhone: body.toPhone ?? null,
        givingPricePaise: body.givingPricePaise,
      });
      void this.emails
        .oeuvreTransferInitiated({ transferId: result.transferId })
        .catch(this.emails.swallow("oeuvre transfer initiated mail"));
      return result;
    } catch (error) {
      rethrow(error);
    }
  }

  /** Start a Razorpay payment for the sender's 5% resale fee. Returns
   *  the gateway order + key + amount for the browser's checkout. Idempotent:
   *  a resumed checkout reuses the existing order id when it's still valid
   *  (not captured and the amount still matches), otherwise a fresh order
   *  is created and recorded against the transfer. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/transfers/:id/fee/intent")
  async createTransferFeeIntent(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
  ): Promise<{
    razorpayOrderId: string;
    razorpayKeyId: string;
    amountPaise: number;
    currency: "INR";
    displayAmount: string;
    givingPricePaise: number;
    artistRoyaltyPaise: number;
    platformFeePaise: number;
  }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const snap = await this.db.collection(Collections.oeuvreTransfers).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No transfer ${id}`, status: 404, code: "not_found" });
    }
    const t = snap.data() as OeuvreTransferDoc;
    if (t.fromUserId !== req.authUser.uid) {
      throw new BadRequestException({ type: "about:blank", title: "This transfer isn't yours", status: 400, code: "not_sender" });
    }
    if (t.status !== "pending") {
      throw new ConflictException({ type: "about:blank", title: `Transfer is ${t.status}`, status: 409, code: "not_pending" });
    }
    if (t.feeStatus === "paid") {
      throw new ConflictException({ type: "about:blank", title: "Fee already paid", status: 409, code: "fee_already_paid" });
    }
    const keyId = this.razorpay.keyId;
    if (!keyId) {
      throw new BadRequestException({ type: "about:blank", title: "Payments are not configured", status: 503, code: "payments_unavailable" });
    }

    let razorpayOrderId = t.feeRazorpayOrderId;
    let needsNew = !razorpayOrderId;
    let replaceExisting = false;
    if (razorpayOrderId) {
      try {
        const existing = await this.razorpay.fetchOrder(razorpayOrderId);
        // Reuse while the order is still open AND the amount still matches
        // what we'd ask for today (defensive against anyone editing the
        // transfer doc out from under us). When we DO have to create a new
        // one, say so to recordOeuvreTransferFeeOrder — otherwise its
        // check-and-set would keep the dead old id.
        if (existing.status === "paid" || existing.amount !== t.feeAmountPaise) {
          needsNew = true;
          replaceExisting = true;
        }
      } catch {
        needsNew = true;
        replaceExisting = true;
      }
    }
    if (needsNew) {
      const gateway = await this.razorpay.createOeuvreResaleFeeOrder({
        transferId: id,
        amountPaise: t.feeAmountPaise,
        senderId: req.authUser.uid,
      });
      try {
        // recordOeuvreTransferFeeOrder returns the canonical id after the
        // check-and-set — if two concurrent /fee-intent calls each created
        // a Razorpay order, the first write wins and the second call's
        // orphaned order is dropped silently (harmless — nothing was paid
        // against it). Using the returned id keeps client + DB in sync so
        // /verify's "order id matches our record" check always passes.
        razorpayOrderId = await recordOeuvreTransferFeeOrder(
          this.db,
          id,
          req.authUser.uid,
          gateway.id,
          { replaceExisting },
        );
      } catch (error) {
        rethrow(error);
      }
    }

    return {
      razorpayOrderId: razorpayOrderId!,
      razorpayKeyId: keyId,
      amountPaise: t.feeAmountPaise,
      currency: "INR",
      displayAmount: `₹${(t.feeAmountPaise / 100).toFixed(2)}`,
      givingPricePaise: t.givingPricePaise,
      artistRoyaltyPaise: t.artistRoyaltyPaise,
      platformFeePaise: t.platformFeePaise,
    };
  }

  /** Verify a transfer fee capture with Razorpay and mark it paid on
   *  our side. Writes the one-row OeuvreSettlement ledger entry. Same
   *  "re-read from the gateway, never trust the browser" discipline
   *  the registration-fee verify uses. */
  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/transfers/:id/fee/verify")
  async verifyTransferFee(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(verifyFeeSchema)) body: VerifyFeeBody,
  ): Promise<{ paid: true; feePaidAt: string } | { paid: false; processing: true }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const snap = await this.db.collection(Collections.oeuvreTransfers).doc(id).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No transfer ${id}`, status: 404, code: "not_found" });
    }
    const t = snap.data() as OeuvreTransferDoc;
    if (t.fromUserId !== req.authUser.uid) {
      throw new BadRequestException({ type: "about:blank", title: "This transfer isn't yours", status: 400, code: "not_sender" });
    }
    if (t.feeStatus === "paid") {
      return { paid: true, feePaidAt: t.feePaidAt?.toDate().toISOString() ?? new Date().toISOString() };
    }
    if (!t.feeRazorpayOrderId || t.feeRazorpayOrderId !== body.razorpayOrderId) {
      throw new BadRequestException({ type: "about:blank", title: "Order id doesn't match our record", status: 400, code: "bad_order" });
    }
    const gateway = await this.razorpay.fetchOrder(body.razorpayOrderId);
    if (gateway.amount !== t.feeAmountPaise) {
      throw new BadRequestException({ type: "about:blank", title: "Amount mismatch", status: 400, code: "amount_mismatch" });
    }
    const payments = await this.razorpay.fetchPayments(body.razorpayOrderId);
    const captured = payments.find((p) => p.status === "captured");
    if (!captured) {
      // No capture YET — but if a payment is authorized (UPI's brief
      // pre-capture window) this is not a failure, it is waiting for
      // Razorpay to finish. Tell the client to poll rather than throwing,
      // so the sender doesn't see a hard error after their money moved.
      // 22 Dec 2026 client report: "paying on Razorpay, then thrown back
      // to the checkout". Fix pairs with the orderService poll loop.
      const authorized = payments.find((p) => p.status === "authorized");
      if (authorized) return { paid: false, processing: true };
      throw new BadRequestException({ type: "about:blank", title: "No captured payment for this order yet", status: 400, code: "no_capture" });
    }
    try {
      await markOeuvreTransferFeePaid(this.db, id, captured.id);
    } catch (error) {
      rethrow(error);
    }
    // Now (and only now) tell the recipient — see the dispatcher comment
    // for the earlier "don't invite them to accept while they can't" bug.
    void this.emails
      .oeuvreTransferFeePaid({ transferId: id })
      .catch(this.emails.swallow("oeuvre transfer fee paid mail"));
    const fresh = (await this.db.collection(Collections.oeuvreTransfers).doc(id).get()).data() as OeuvreTransferDoc;
    return { paid: true, feePaidAt: fresh.feePaidAt?.toDate().toISOString() ?? new Date().toISOString() };
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/transfers/:id/accept")
  async acceptTransfer(@Req() req: AuthenticatedRequest, @Param("id") id: string): Promise<{ ok: true }> {
    const user = await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await acceptOeuvreTransfer(this.db, id, req.authUser.uid, user.name);
      void this.emails
        .oeuvreTransferAccepted({ transferId: id })
        .catch(this.emails.swallow("oeuvre transfer accepted mail"));
      return { ok: true };
    } catch (error) {
      rethrow(error);
    }
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/transfers/:id/reject")
  async rejectTransfer(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(transferRejectSchema)) body: TransferRejectBody,
  ): Promise<{ ok: true }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await rejectOeuvreTransfer(this.db, id, req.authUser.uid, body.reason);
      void this.emails
        .oeuvreTransferRejected({ transferId: id })
        .catch(this.emails.swallow("oeuvre transfer rejected mail"));
      return { ok: true };
    } catch (error) {
      rethrow(error);
    }
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(200)
  @Post("v2/oeuvre/transfers/:id/cancel")
  async cancelTransfer(@Req() req: AuthenticatedRequest, @Param("id") id: string): Promise<{ ok: true }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    try {
      await cancelOeuvreTransfer(this.db, id, req.authUser.uid);
      void this.emails
        .oeuvreTransferCancelled({ transferId: id })
        .catch(this.emails.swallow("oeuvre transfer cancelled mail"));
      return { ok: true };
    } catch (error) {
      rethrow(error);
    }
  }

  // --- Earnings + payouts ---------------------------------------------
  //
  // Oeuvre users earn 2% artist royalty when a piece they registered is
  // resold on .art (see passport.chain[0] / oeuvreResaleFeePostings).
  // Balance accumulates in the oeuvre_artist_payable ledger account;
  // payout is a request-then-admin-approve flow that discharges the
  // balance to the user's registered bank account (Razorpay payout in
  // production, manual UTR until RazorpayX integration lands — admin
  // just marks approved and does the transfer out-of-band).

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @Get("v2/oeuvre/earnings")
  async earnings(@Req() req: AuthenticatedRequest): Promise<{
    balancePaise: number;
    minWithdrawalPaise: number;
    canWithdraw: boolean;
    bankAccountOnFile: boolean;
    withdrawals: Array<{
      id: string;
      amountPaise: number;
      status: string;
      requestedAt: string;
      processedAt: string | null;
    }>;
  }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const [{ balancePaise }, requests, rates, bankOk] = await Promise.all([
      getWalletBalance(this.db, "oeuvre_artist_payable", req.authUser.uid),
      listWithdrawalRequests(this.db, req.authUser.uid, "oeuvre_artist_payable"),
      loadActiveRates(new FirestoreRateConfigStore(this.db)),
      import("@galleryzone/db").then((m) => m.hasOeuvreBankAccount(this.db, req.authUser.uid)),
    ]);
    // Subtract any pending withdrawal from the display balance so the
    // user can see at a glance how much they can actually request now
    // (matches the server-side decrement inside requestWithdrawal).
    const pending = requests
      .filter((w) => w.status === "pending")
      .reduce((sum, w) => sum + w.amountPaise, 0);
    const available = balancePaise - pending;
    return {
      balancePaise: available,
      minWithdrawalPaise: rates.minWithdrawalPaise,
      canWithdraw: bankOk && available >= rates.minWithdrawalPaise,
      bankAccountOnFile: bankOk,
      withdrawals: requests.map((w) => ({
        id: w.id,
        amountPaise: w.amountPaise,
        status: w.status,
        requestedAt: w.requestedAt.toISOString(),
        processedAt: w.processedAt?.toISOString() ?? null,
      })),
    };
  }

  @Roles("customer", "artist", "aggregator", "oeuvre", "admin")
  @HttpCode(201)
  @Post("v2/oeuvre/withdrawals")
  async requestOeuvrePayout(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(z.object({ amountPaise: z.number().int().positive() }).strict()))
    body: { amountPaise: number },
  ): Promise<{ withdrawalId: string }> {
    await requireOeuvreRole(this.db, req.authUser.uid);
    const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
    try {
      const result = await requestWithdrawal({
        db: this.db,
        userId: req.authUser.uid,
        accountType: "oeuvre_artist_payable",
        amountPaise: body.amountPaise,
        rates,
      });
      void this.emails
        .oeuvreWithdrawalRequested({ withdrawalId: result.withdrawalId, userId: req.authUser.uid, amountPaise: body.amountPaise })
        .catch(this.emails.swallow("oeuvre withdrawal requested mail"));
      return result;
    } catch (error) {
      if (error instanceof WithdrawalError) {
        throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "withdrawal_rejected" });
      }
      if (error instanceof IllegalTransitionError) {
        throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "illegal_transition" });
      }
      throw error;
    }
  }

  // --- Public passport (NFC/QR scan target) ---------------------------

  @Public()
  @Get("v1/verify/oeuvre/:passportId")
  async publicPassport(@Param("passportId") passportId: string) {
    const passport = await readOeuvrePassport(this.db, passportId);
    if (!passport) {
      throw new NotFoundException({ type: "about:blank", title: "Passport not found", status: 404, code: "not_found" });
    }
    return passport;
  }
}
