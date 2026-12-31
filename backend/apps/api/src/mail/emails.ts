// The service behind every email: look up what is needed, write the email with
// its template, record the in-app copy, hand it to the Mailer. Callers `void`
// these from the request path, so a mail failure is logged and never becomes an
// API error.
//
// The words live in templates.ts and the look in layout.ts. This file is the
// plumbing, and the place where each email's idempotency key is decided: the key
// is what stops a retried request or a duplicate webhook from sending twice, so
// an email that can legitimately happen again (a second rejection, a resent
// link) carries something that changes with each occurrence.

import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  Collections,
  accountsForEmails,
  notificationIdFor,
  readNotificationPreferences,
  recordNotifications,
  type AggregatorHoldingDoc,
  type AggregatorRemittanceDoc,
  type AggregatorSaleDoc,
  type ArtworkDoc,
  type BlogDoc,
  type Db,
  type HoldingReportRow,
  type OrderDoc,
  type PhysicalCoaRequestDoc,
  type RemittanceReminder,
  type ReservationIntentDoc,
  type SettlementDoc,
  type SetupReminder,
  type UserDoc,
  type WalletTopupDoc,
} from "@galleryzone/db";
import type { OrderStatus } from "@galleryzone/domain";
import type { AppEnv } from "@galleryzone/config";
import { DB, ENV } from "../db.module.ts";
import { renderEmail } from "./layout.ts";
import { handoutAttachment } from "./handouts.ts";
import { Mailer } from "./mailer.ts";
import { MailOutbox } from "./outbox.ts";
import { PushSender } from "./push.ts";
import { asText } from "./rich.ts";
import * as T from "./templates.ts";
import { buildTemplateMessage, carriesSecret, linkSuffix, whatsappTemplates } from "./whatsapp-messages.ts";
import { normalisePhoneForWhatsApp } from "../sms/whatsapp-helpers.ts";
import { WhatsAppOutbox } from "../sms/whatsapp-outbox.ts";

export { inr } from "./templates.ts";

/** Pulls the oobCode out of a Firebase action link so the email can point at OUR page, not Firebase's handler. */
export function oobCodeOf(actionLink: string): string | null {
  try {
    return new URL(actionLink).searchParams.get("oobCode");
  } catch {
    return null;
  }
}

/** One-time links and codes only ever travel by email: they go to whoever typed the address, and work once. */
const EMAIL_ONLY = ["password-reset/", "verify-email/", "signup-email-otp/", "password-reset-otp/"];

/**
 * Sent inside the request, not queued: someone is waiting for it, or it carries
 * a one-time code or link that should not sit in the database.
 */
const SENT_AT_ONCE = ["signup-email-otp/", "password-reset-otp/", "password-reset/", "verify-email/", "welcome/"];

/** A key part that changes every time, for emails that can legitimately happen again. */
const again = (): string => Date.now().toString(36);

@Injectable()
export class Emails {
  private readonly logger = new Logger(Emails.name);
  private readonly ctx: T.Ctx;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) env: AppEnv,
    private readonly mailer: Mailer,
    private readonly push: PushSender,
    private readonly outbox: MailOutbox,
    private readonly whatsapp: WhatsAppOutbox,
  ) {
    this.ctx = {
      site: (process.env.PUBLIC_SITE_URL || env.corsOrigins[0] || "https://www.galleryzone.in").replace(/\/$/, ""),
      oeuvreSite: (process.env.PUBLIC_OEUVRE_SITE_URL || "https://galleryzone.art").replace(/\/$/, ""),
    };
  }

  /** True when outgoing email can actually reach a stranger (not just the
   *  Resend sandbox owner). OTP flows check this before issuing codes. */
  get canDeliverExternally(): boolean {
    return this.mailer.canDeliverExternally;
  }

  /** Why canDeliverExternally is false, or null if it's fine. */
  get setupHint(): string | null {
    return this.mailer.setupHint;
  }

  // ── Plumbing ──────────────────────────────────────────────────────────

  private async read<D>(collection: string, id: string): Promise<D | undefined> {
    return (await this.db.collection(collection).doc(id).get()).data() as D | undefined;
  }

  private async user(uid: string): Promise<(UserDoc & { uid: string }) | null> {
    const doc = await this.read<UserDoc>(Collections.users, uid);
    return doc ? { uid, ...doc } : null;
  }

  private artwork(artworkId: string): Promise<ArtworkDoc | undefined> {
    return this.read<ArtworkDoc>(Collections.artworks, artworkId);
  }

  private async admins(): Promise<string[]> {
    const snap = await this.db.collection(Collections.users).where("role", "==", "admin").get();
    return snap.docs.map((d) => (d.data() as UserDoc).email).filter(Boolean);
  }

  /** A CTA on our own site, as a path; anything else isn't kept in the inbox. */
  private inAppPath(url: string | undefined): string | null {
    if (!url || !url.startsWith(this.ctx.site) || carriesSecret(url)) return null;
    return url.slice(this.ctx.site.length) || "/";
  }

  /**
   * Tells people about one event on every channel they have: the in-app copy
   * FIRST (so a mail-provider outage can't lose it), then a push to their
   * phones, a WhatsApp message if the event has one and they said yes, and the
   * email. Nothing is sent when there is nobody to send to or the template had
   * nothing to say.
   *
   * The push goes only with a NEW in-app copy, so a repeated webhook can't buzz
   * a phone twice. `once` holds the email to that rule too, for reminders found
   * again on every sweep; other emails rely on their idempotency key, so a
   * retry after a crash still sends them.
   */
  private async deliver(
    key: string,
    to: string | string[],
    content: T.Content | null,
    attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>,
    { once = false } = {},
  ): Promise<void> {
    if (!content) return;
    const recipients = [...new Set((Array.isArray(to) ? to : [to]).filter(Boolean))];
    if (!recipients.length) return;
    const { layout } = content;
    if (!EMAIL_ONLY.some((p) => key.startsWith(p))) {
      try {
        const accounts = await accountsForEmails(this.db, recipients);
        const copy = { title: content.subject, body: asText(layout.paragraphs[0] ?? ""), url: this.inAppPath(layout.cta?.url) };
        const fresh = await recordNotifications(this.db, { key, uids: accounts.map((a) => a.uid), ...copy });
        if (once && !fresh.length) return;
        // Not awaited: the request shouldn't wait for Google.
        void this.push.sendToUsers(this.db, fresh, { ...copy, notificationId: notificationIdFor(key) }).catch(this.swallow(`push ${key}`));
        await this.queueWhatsApp(key, accounts, content);
      } catch (error) {
        this.logger.warn(`in-app, push or WhatsApp for ${key} failed: ${String(error)}`);
        // The next sweep tries again; an email now would go out a second time then.
        if (once) return;
      }
    }
    const { html, text } = renderEmail(this.ctx, layout);
    const mail = {
      to: recipients,
      subject: content.subject,
      html,
      text,
      idempotencyKey: key,
      replyTo: content.replyTo,
      tag: key.split("/")[0],
    };
    // Attachments are too big for a queue entry. MAIL_OUTBOX=false sends everything at once.
    const queue = this.mailer.enabled && !attachments?.length && !SENT_AT_ONCE.some((p) => key.startsWith(p)) && process.env.MAIL_OUTBOX !== "false";
    if (queue) {
      await this.outbox.queue(mail).catch(async (error: unknown) => {
        this.logger.warn(`could not queue ${mail.tag}: ${String(error)}`);
        await this.mailer.send(mail);
      });
    } else {
      await this.mailer.send({ ...mail, ...(attachments && attachments.length ? { attachments } : {}) });
    }
  }

  /** Queues the event's WhatsApp message for everyone who confirmed their number and has WhatsApp updates on. */
  private async queueWhatsApp(key: string, accounts: Array<UserDoc & { uid: string }>, content: T.Content): Promise<void> {
    const message = content.whatsapp;
    if (!message || !this.whatsapp.enabled) return;
    const template = whatsappTemplates[message.template];
    const base = (template.oeuvre ? this.ctx.oeuvreSite : undefined) ?? this.ctx.site;
    for (const account of accounts) {
      if (!account.phone || !account.phoneVerifiedAt) continue;
      const prefs = await readNotificationPreferences(this.db, account.uid);
      if (!prefs.whatsappEnabled || (template.marketing && !prefs.marketing)) continue;
      const body = buildTemplateMessage(normalisePhoneForWhatsApp(account.phone), message, linkSuffix(content.layout.cta?.url, base));
      await this.whatsapp.queue(key, account.uid, { phone: account.phone, body });
    }
  }

  // ── Account ───────────────────────────────────────────────────────────

  async welcome(uid: string, verifyUrl: string | null) {
    const u = await this.user(uid);
    if (!u) return;
    // Attach the role-appropriate walkthrough handout. Artists get
    // the sign-in guide; aggregators get the 8-step lifecycle deck.
    // Other roles (customer, admin) get no attachment — the generic
    // welcome copy is all they need.
    const extras =
      u.role === "artist"
        ? [handoutAttachment("artist-signin-walkthrough")]
        : u.role === "aggregator"
          ? [handoutAttachment("aggregator-signup-lifecycle")]
          : undefined;
    await this.deliver(
      `welcome/${uid}`,
      u.email,
      T.welcome({ name: u.name, role: u.role, verifyUrl }, this.ctx),
      extras,
    );
  }

  /**
   * The confirmation link, sent again on request. It must not share the
   * welcome's key: each resend carries a fresh link, so the body differs, and
   * the provider refuses a reused key with a different body (409), which meant
   * "resend" sent nothing for the first 24 hours.
   */
  async resendVerification(uid: string, verifyUrl: string) {
    const u = await this.user(uid);
    if (!u) return;
    await this.deliver(`verify-email/${uid}/${again()}`, u.email, T.verifyEmail({ role: u.role, verifyUrl }));
  }

  async passwordReset(email: string, name: string | null, resetUrl: string) {
    await this.deliver(`password-reset/${email}/${again()}`, email, T.passwordReset({ name, resetUrl }));
  }

  /** Six-digit email OTP for sign-up verification. `again()` on the key so a
   *  resent code isn't rejected as a duplicate by the mail provider. */
  async signupEmailOtp(email: string, name: string | null, code: string) {
    await this.deliver(
      `signup-email-otp/${email}/${again()}`,
      email,
      T.signupEmailOtp({ code, name }),
    );
  }

  /** Six-digit email OTP for password reset. The user types the code into our
   *  own reset screen; no link is sent. */
  async passwordResetOtp(email: string, name: string | null, code: string) {
    await this.deliver(
      `password-reset-otp/${email}/${again()}`,
      email,
      T.passwordResetOtp({ code, name }),
    );
  }

  /** The welcome on WhatsApp: a number is only ours to write to once its owner has confirmed it. */
  async phoneConfirmed(uid: string) {
    const u = await this.user(uid);
    if (!u) return;
    const { whatsappEnabled } = await readNotificationPreferences(this.db, uid);
    await this.deliver(`phone-confirmed/${uid}/${again()}`, u.email, T.phoneConfirmed({ name: u.name, role: u.role, whatsapp: whatsappEnabled && this.whatsapp.enabled }, this.ctx));
  }

  async passwordChanged(uid: string) {
    const u = await this.user(uid);
    if (u) await this.deliver(`password-changed/${uid}/${again()}`, u.email, T.passwordChanged({ name: u.name, role: u.role, at: new Date() }));
  }

  async setupReminder(input: SetupReminder) {
    const u = await this.user(input.uid);
    if (u) await this.deliver(`setup-reminder/${input.uid}/${input.stage}`, u.email, T.setupReminder({ name: u.name, role: u.role, step: input.step, path: input.path }, this.ctx), undefined, { once: true });
  }

  /** KYC, GSTIN or bank details are in: the person hears we have them, the admins hear there is something to check. */
  async checkSubmitted(uid: string, kind: T.CheckKind) {
    const [u, admins] = await Promise.all([this.user(uid), this.admins()]);
    if (!u) return;
    const n = again();
    await this.deliver(`check-submitted/${kind}/${uid}/${n}`, u.email, T.checkSubmitted({ kind, role: u.role }, this.ctx));
    await this.deliver(`check-submitted-admin/${kind}/${uid}/${n}`, admins, T.checkSubmittedAdmin({ kind, name: u.name, role: u.role }, this.ctx));
  }

  async deletionRequested(input: { userId: string; reason: string }) {
    const [u, admins] = await Promise.all([this.user(input.userId), this.admins()]);
    if (!u) return;
    const n = again();
    await this.deliver(`deletion-requested/${input.userId}/${n}`, u.email, T.deletionRequested({ role: u.role }));
    await this.deliver(`deletion-requested-admin/${input.userId}/${n}`, admins, T.deletionRequestedAdmin({ name: u.name, reason: input.reason }, this.ctx));
  }

  async deletionDeclined(input: { userId: string; note: string | null }) {
    const u = await this.user(input.userId);
    if (u) await this.deliver(`deletion-declined/${input.userId}/${again()}`, u.email, T.deletionDeclined({ role: u.role, note: input.note }));
  }

  /** The website's contact form. Only an email to the sender, who may not have an account. */
  async enquiryReceived(input: { id: string; type: string; name: string; email: string; senderRole: string; message: string }) {
    await this.deliver(`enquiry-received/${input.id}`, input.email, T.enquiryReceived({ name: input.name }, this.ctx));
    await this.deliver(`enquiry-admin/${input.id}`, await this.admins(), T.enquiryAdmin(input, this.ctx));
  }

  async weeklyDigest(input: { uid: string; week: string; total: number; pieces: Array<{ title: string; artist: string }> }) {
    const u = await this.user(input.uid);
    if (u) await this.deliver(`weekly-digest/${input.uid}/${input.week}`, u.email, T.weeklyDigest({ name: u.name, role: u.role, total: input.total, pieces: input.pieces }, this.ctx), undefined, { once: true });
  }

  async accountStatusChanged(input: { userId: string; status: string }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(`account-${input.status}/${input.userId}/${again()}`, user.email, T.accountStatus({ status: input.status, role: user.role }));
  }

  /** A changed payout destination always gets mailed: the real owner has to hear about it even when someone else made the change. */
  async bankAccountChanged(input: { userId: string; maskedAccount: string | null }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(`bank-changed/${input.userId}/${again()}`, user.email, T.bankAccountChanged({ maskedAccount: input.maskedAccount, role: user.role }, this.ctx));
  }

  async deactivationRequested(input: { userId: string; reason: string }) {
    const [user, admins] = await Promise.all([this.user(input.userId), this.admins()]);
    if (user) await this.deliver(`deactivation-requested/${input.userId}`, user.email, T.deactivationRequested({ role: user.role }));
    await this.deliver(`deactivation-requested-admin/${input.userId}`, admins, T.deactivationRequestedAdmin({ name: user?.name ?? input.userId, reason: input.reason }, this.ctx));
  }

  async deactivationDecided(input: { userId: string; approved: boolean; note?: string | undefined }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(`deactivation-${input.approved ? "approved" : "rejected"}/${input.userId}`, user.email, T.deactivationDecided({ approved: input.approved, note: input.note, role: user.role }));
  }

  /** Formal account-deletion confirmation. Called when admin confirms a
   *  user-initiated deletion request. Separate from deactivationDecided:
   *  this one's copy is long-form and specifically crafted for the
   *  Indian DPDP Act 2023 "formal written confirmation" expectation.
   *  Client flag 7 Dec 2026. */
  async accountDeletionConfirmed(input: { userId: string }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(
      `account-deletion-confirmed/${input.userId}`,
      user.email,
      T.accountDeletionConfirmed({ name: user.name, email: user.email, phone: user.phone ?? null, role: user.role }),
    );
  }

  // ── Artworks ──────────────────────────────────────────────────────────

  /** Keyed per submission: an artist who is returned a piece and resubmits it the same day must still reach the review queue. */
  async artworkSubmitted(artworkId: string, artistId: string, title: string) {
    const [artist, admins] = await Promise.all([this.user(artistId), this.admins()]);
    const n = again();
    if (artist) {
      // Attach the Steps 4–6 handout to the artist's own copy — walks
      // them through the "next after listing" actions. Admins get the
      // admin-facing version without the handout.
      const listHandout = handoutAttachment("artist-list-artwork");
      await this.deliver(
        `artwork-submitted/${artworkId}/${n}`,
        artist.email,
        T.artworkSubmitted({ title }, this.ctx),
        [listHandout],
      );
    }
    await this.deliver(`artwork-submitted-admin/${artworkId}/${n}`, admins, T.artworkSubmittedAdmin({ title, artistName: artist?.name ?? "An artist" }, this.ctx));
  }

  async artworkApproved(artworkId: string, artistId: string, title: string, certificateNumber: string | null) {
    const artist = await this.user(artistId);
    if (!artist) return;
    await this.deliver(`artwork-approved/${artworkId}`, artist.email, T.artworkApproved({ title, artworkId, certificateNumber }, this.ctx));
  }

  async artworkRejected(artworkId: string, artistId: string, title: string, reason: string) {
    const artist = await this.user(artistId);
    if (!artist) return;
    await this.deliver(`artwork-rejected/${artworkId}/${again()}`, artist.email, T.artworkRejected({ title, artworkId, reason }, this.ctx));
  }

  /** An admin pulling a live piece off the marketplace was entirely silent; nothing called this until now. */
  async artworkDelisted(input: { artworkId: string; reason?: string | undefined }) {
    const artwork = await this.artwork(input.artworkId);
    const artist = artwork ? await this.user(artwork.artistId) : null;
    if (!artwork || !artist) return;
    await this.deliver(`artwork-delisted/${input.artworkId}/${again()}`, artist.email, T.artworkDelisted({ title: artwork.title, reason: input.reason }, this.ctx));
  }

  /**
   * A tag that was linked but never locked (NFC_IMPLEMENTATION.md §13). Sent at
   * 48 hours and again at 7 days; the key carries the link time, so a re-link
   * starts the clock (and the mails) afresh. "nudge" is an admin chasing it by
   * hand, and is always sent.
   */
  async nfcLockReminder(input: { artworkId: string; artistId: string; title: string; stage: "48h" | "5d" | "7d" | "nudge"; linkedAt: Date | null }) {
    const artist = await this.user(input.artistId);
    if (!artist) return;
    const key = input.stage === "nudge" ? `nfc-lock-nudge/${input.artworkId}/${again()}` : `nfc-lock-reminder/${input.artworkId}/${input.stage}/${input.linkedAt?.getTime() ?? 0}`;
    await this.deliver(key, artist.email, T.nfcLockReminder({ title: input.title, stage: input.stage, linked: input.linkedAt !== null }, this.ctx));
  }

  async blogDecided(input: { blogId: string; approved: boolean; note?: string | null | undefined }) {
    const blog = await this.read<BlogDoc>(Collections.blogs, input.blogId);
    const author = blog ? await this.user(blog.authorId) : null;
    if (!blog || !author) return;
    await this.deliver(`blog-${input.approved ? "published" : "returned"}/${input.blogId}/${input.approved ? "" : again()}`, author.email, T.blogDecided({ title: blog.title, approved: input.approved, note: input.note ?? null, slug: blog.slug }, this.ctx));
  }

  async externalSaleFeeDecided(input: { penaltyId: string; artistId: string; title: string; amountPaise: number; waived: boolean; note?: string | undefined }) {
    const artist = await this.user(input.artistId);
    if (!artist) return;
    await this.deliver(`external-fee-${input.waived ? "waived" : "approved"}/${input.penaltyId}`, artist.email, T.externalSaleFeeDecided({ title: input.title, amountPaise: input.amountPaise, waived: input.waived, note: input.note }, this.ctx));
  }

  // ── Orders ────────────────────────────────────────────────────────────

  async orderPaid(input: { orderId: string; customerId: string; artistId: string; title: string; totalPaise: number; artistNetPaise: number }) {
    const [buyer, artist] = await Promise.all([this.user(input.customerId), this.user(input.artistId)]);
    if (buyer) await this.deliver(`order-paid-buyer/${input.orderId}`, buyer.email, T.orderPaidBuyer({ orderId: input.orderId, title: input.title, totalPaise: input.totalPaise }, this.ctx));
    if (artist) {
      // Marketplace artist email — the long client-exact copy with Path
      // A handout attached. Pulls artwork details so the email shows
      // medium + size + listed price + a direct artwork link. If the
      // order can't be read (shouldn't happen — this runs AFTER the
      // order writes), skip rather than send an email with garbage
      // fields; ops can trigger a resend once the data settles.
      const order = await this.read<OrderDoc>(Collections.orders, input.orderId);
      if (!order) {
        this.logger.warn(
          `orderPaid artist mail skipped: order ${input.orderId} not readable`,
        );
      } else {
        const artwork = await this.artwork(order.artworkId);
        const pathAHandout = handoutAttachment("sell-marketplace-pathA");
        await this.deliver(
          `order-paid-artist/${input.orderId}`,
          artist.email,
          T.artistOrderConfirmedMarketplace(
            {
              artworkId: order.artworkId,
              title: input.title,
              artistName: artist.name,
              medium: artwork?.medium ?? null,
              sizeText: artwork ? buildSizeText(artwork) : null,
              // Listed price = full buyer-paid amount (what the artwork
              // sold at). artistNet is the payout AFTER deductions,
              // which belongs on the settlement note, not here.
              listedPricePaise: input.totalPaise,
              artworkUrl: `${this.ctx.site}/dashboard/artworks/${order.artworkId}`,
            },
            this.ctx,
          ),
          [pathAHandout],
        );
      }
    }
  }

  /**
   * Keyed to the real OrderStatus values. "pending" and "paid" are deliberately
   * absent (orderPaid covers that moment), and "packed" goes to the buyer only.
   * The courier hand-over and the delivery used to have emails of their own that
   * nothing ever called; their words now live in the transit and delivered ones.
   */
  async orderStatus(input: { orderId: string; customerId: string; artistId: string | null; title: string; status: OrderStatus }) {
    const quote = input.status === "transit" ? (await this.read<OrderDoc>(Collections.orders, input.orderId))?.shippingQuote : null;
    const facts = { orderId: input.orderId, title: input.title, status: input.status, carrier: quote?.carrier ?? null, estimatedDays: quote?.estimatedDeliveryDays ?? null };
    const buyer = await this.user(input.customerId);
    if (buyer) await this.deliver(`order-${input.status}-buyer/${input.orderId}`, buyer.email, T.orderStatusBuyer(facts, this.ctx));
    const artist = input.artistId ? await this.user(input.artistId) : null;
    if (artist) {
      // On delivery, attach the transfer-rights handout — the piece
      // is now with the collector and the artist's transfer-rights
      // obligations begin from the delivered moment.
      const extras =
        input.status === "delivered"
          ? [handoutAttachment("transfer-rights")]
          : undefined;
      await this.deliver(
        `order-${input.status}-artist/${input.orderId}`,
        artist.email,
        T.orderStatusArtist(facts, this.ctx),
        extras,
      );
    }
  }

  /** `day` is in the key: after a failed attempt the parcel goes out again, and that is worth another message. */
  async outForDelivery(input: { orderId: string; day: string }) {
    const order = await this.read<OrderDoc>(Collections.orders, input.orderId);
    if (!order) return;
    const [buyer, artwork] = await Promise.all([this.user(order.customerId), this.artwork(order.artworkId)]);
    if (buyer) await this.deliver(`order-out-for-delivery/${input.orderId}/${input.day}`, buyer.email, T.outForDelivery({ orderId: input.orderId, title: artwork?.title ?? "Your artwork" }, this.ctx));
  }

  /** Lost, damaged, refused, coming back: only a person can sort these out. */
  async deliveryProblem(input: { reference: string; artworkId: string | null; problem: string; courierStatus: string; day: string }) {
    const artwork = input.artworkId ? await this.artwork(input.artworkId) : undefined;
    await this.deliver(`delivery-problem/${input.reference}/${input.problem}/${input.day}`, await this.admins(), T.deliveryProblemAdmin({ reference: input.reference, title: artwork?.title ?? "a shipment", problem: input.problem, courierStatus: input.courierStatus }, this.ctx));
  }

  /** The buyer got as far as the gateway and it didn't go through. */
  async paymentFailed(input: { orderId: string; customerId: string; title: string; totalPaise: number }) {
    const buyer = await this.user(input.customerId);
    if (!buyer) return;
    await this.deliver(`payment-failed/${input.orderId}`, buyer.email, T.paymentFailed({ orderId: input.orderId, title: input.title, totalPaise: input.totalPaise }, this.ctx));
  }

  /**
   * Opt-out reminder: anyone with notificationPreferences.abandonedCart === false
   * is skipped. The caller must fire it once per cart entry (the key encodes the
   * entry). Nothing calls it yet: it needs a scheduled job and an owner's go-ahead.
   */
  async abandonedCart(input: { uid: string; firstArtworkTitle: string; extraCount: number; cartEntryKey: string }) {
    const user = await this.user(input.uid);
    if (!user) return;
    if (!(await readNotificationPreferences(this.db, input.uid)).abandonedCart) return;
    await this.deliver(`abandoned-cart/${input.uid}/${input.cartEntryKey}`, user.email, T.abandonedCart({ title: input.firstArtworkTitle, extraCount: input.extraCount }, this.ctx));
  }

  // ── Ownership and certificates ────────────────────────────────────────

  async transferInvite(input: { transferId: string; toEmail: string; toName: string; fromName: string; title: string; kind: string; givingPricePaise: number | null }) {
    await this.deliver(
      `transfer-invite/${input.transferId}`,
      input.toEmail,
      T.transferInvite(
        {
          transferId: input.transferId,
          toName: input.toName,
          fromName: input.fromName,
          title: input.title,
          kind: input.kind,
          givingPricePaise: input.givingPricePaise,
        },
        this.ctx,
      ),
    );
  }

  /** Tells the SENDER the recipient confirmed and the 5% fee is now due. */
  async transferFeeDue(input: { transferId: string; title: string; toName: string; fromUserId: string | null; givingPricePaise: number; feeTotalPaise: number }) {
    const sender = input.fromUserId ? await this.user(input.fromUserId) : null;
    if (!sender) return;
    await this.deliver(
      `transfer-fee-due/${input.transferId}`,
      sender.email,
      T.transferFeeDue(
        {
          transferId: input.transferId,
          title: input.title,
          toName: input.toName,
          givingPricePaise: input.givingPricePaise,
          feeTotalPaise: input.feeTotalPaise,
          role: sender.role,
        },
        this.ctx,
      ),
    );
  }

  /** Tells the person who made the offer. */
  async transferAccepted(input: { transferId: string; artworkId: string; title: string; toName: string; kind: string; fromUserId: string | null }) {
    const sender = input.fromUserId ? await this.user(input.fromUserId) : null;
    if (!sender) return;
    await this.deliver(`transfer-accepted/${input.transferId}`, sender.email, T.transferAccepted({ artworkId: input.artworkId, title: input.title, toName: input.toName, kind: input.kind, role: sender.role }, this.ctx));
  }

  /** The invitee said no: tell the person who made the offer. */
  async transferDeclined(input: { transferId: string; artworkId: string; title: string; toName: string; kind: string; fromUserId: string | null }) {
    const sender = input.fromUserId ? await this.user(input.fromUserId) : null;
    if (!sender) return;
    await this.deliver(`transfer-declined/${input.transferId}`, sender.email, T.transferDeclined({ artworkId: input.artworkId, title: input.title, toName: input.toName, kind: input.kind, role: sender.role }, this.ctx));
  }

  /** The sender withdrew: tell the person who was invited, who may not have an account yet. */
  async transferCancelled(input: { transferId: string; toEmail: string | null; fromName: string; title: string; kind: string }) {
    if (!input.toEmail) return;
    await this.deliver(`transfer-cancelled/${input.transferId}`, input.toEmail, T.transferCancelled({ title: input.title, fromName: input.fromName, kind: input.kind }));
  }

  async physicalCoaRequested(input: { requestId: string; artistId: string; title: string; requestedByName: string }) {
    const artist = await this.user(input.artistId);
    if (!artist) return;
    await this.deliver(`coa-request/${input.requestId}`, artist.email, T.physicalCoaRequested({ title: input.title, requestedByName: input.requestedByName }, this.ctx));
  }

  /** The other half of the request: whoever asked hears that the printed certificate is on its way. */
  async physicalCoaDispatched(requestId: string) {
    const request = await this.read<PhysicalCoaRequestDoc>(Collections.physicalCoaRequests, requestId);
    if (!request) return;
    const [artwork, requester] = await Promise.all([this.artwork(request.artworkId), this.user(request.requestedByUserId)]);
    if (!artwork || !requester) return;
    await this.deliver(`coa-dispatched/${requestId}`, requester.email, T.physicalCoaDispatched({ title: artwork.title, courierRef: request.courierRef, role: requester.role }, this.ctx));
  }

  // ── Compliance and agreements ─────────────────────────────────────────

  /**
   * GST and KYC decisions both gate something: KYC blocks payouts outright, and
   * an aggregator can't reserve a piece until their GSTIN is approved (client,
   * 30 Sep 2026). Keyed per decision, so a second rejection after a resubmission
   * is a new email and not a duplicate.
   */
  async complianceDecided(input: { userId: string; kind: "gst" | "kyc" | "payout"; decisionId: string; approved: boolean; reason?: string | undefined }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(`${input.kind}-${input.approved ? "approved" : "rejected"}/${input.userId}/${input.decisionId}`, user.email, T.complianceDecided({ kind: input.kind, approved: input.approved, reason: input.reason, role: user.role }, this.ctx));
  }

  async mouSigned(input: { uid: string; party: "artist" | "aggregator"; version: string; signatureName: string; signedAt: Date }) {
    const user = await this.user(input.uid);
    if (!user) return;
    await this.deliver(`mou-signed/${input.uid}/${input.party}/${input.version}`, user.email, T.mouSigned({ party: input.party, version: input.version, signatureName: input.signatureName, signedAt: input.signedAt, name: user.name }, this.ctx));
  }

  // ── Aggregators ───────────────────────────────────────────────────────

  /**
   * A physical artwork leaves the artist's studio for a partner gallery. Both
   * sides need this in writing: the artist because their work is moving, the
   * aggregator because it is the record of the terms and the advance.
   */
  async aggregatorReserved(input: { holdingId: string; artworkId: string; aggregatorId: string; advanceAmountPaise: number; deliveryDepositPaise?: number; displayPricePaise: number; expiresAt: Date; providerPaymentId?: string | null }) {
    const artwork = await this.artwork(input.artworkId);
    if (!artwork?.artistId) return;
    const [artist, aggregator, admins] = await Promise.all([
      this.user(artwork.artistId),
      this.user(input.aggregatorId),
      this.admins(),
    ]);
    if (artist) {
      await this.deliver(`holding-reserved-artist/${input.holdingId}`, artist.email, T.holdingReservedArtist({ title: artwork.title, gallery: aggregator?.name ?? "a partner gallery", until: input.expiresAt, tagLocked: Boolean(artwork.nfcLockedAt) }, this.ctx));
    }
    if (aggregator) {
      // Attach the Steps 3–8 detailed handout — walks the aggregator
      // through what happens from reservation to sale.
      const reservationHandout = handoutAttachment("aggregator-reservation-detail");
      await this.deliver(
        `holding-reserved-aggregator/${input.holdingId}`,
        aggregator.email,
        T.holdingReservedAggregator({ title: artwork.title, until: input.expiresAt, advancePaise: input.advanceAmountPaise, displayPricePaise: input.displayPricePaise }, this.ctx),
        [reservationHandout],
      );
    }
    // Admin notification — client-flagged gap 28 Nov 2026: admin had
    // zero visibility when an aggregator paid. Surfaces the money
    // flow + Razorpay payment id so admin can reconcile against
    // Razorpay dashboard on sight.
    await this.deliver(
      `holding-reserved-admin/${input.holdingId}`,
      admins,
      T.holdingReservedAdmin(
        {
          title: artwork.title,
          aggregatorName: aggregator?.name ?? "An aggregator",
          artistName: artist?.name ?? "The artist",
          advancePaise: input.advanceAmountPaise,
          deliveryPaise: input.deliveryDepositPaise ?? 0,
          displayPricePaise: input.displayPricePaise,
          paymentId: input.providerPaymentId ?? "(not available)",
          artworkId: input.artworkId,
          holdingId: input.holdingId,
        },
        this.ctx,
      ),
    );
  }

  /**
   * The same emails, for the route that pays by gateway first and creates the
   * holding afterwards (the website's). It only knows the holding's id, so it
   * reads the rest, and it sends the price warning too, which that route
   * never did. Safe to call from both the browser's verify and the webhook: the keys
   * are the holding's.
   */
  async holdingReservedById(holdingId: string) {
    const holding = await this.read<AggregatorHoldingDoc>(Collections.aggregatorHoldings, holdingId);
    if (!holding) return;
    // Look up the intent that finalized into this holding so we can
    // attach the Razorpay payment id to the admin notification.
    const intentsSnap = await this.db
      .collection(Collections.reservationIntents)
      .where("holdingId", "==", holdingId)
      .limit(1)
      .get();
    const intent = intentsSnap.docs[0]?.data() as { providerPaymentId?: string | null } | undefined;
    await this.aggregatorReserved({
      holdingId,
      artworkId: holding.artworkId,
      aggregatorId: holding.aggregatorId,
      advanceAmountPaise: holding.advanceAmountPaise,
      deliveryDepositPaise: holding.deliveryDepositPaise ?? 0,
      displayPricePaise: holding.displayPricePaise,
      expiresAt: holding.expiresAt.toDate(),
      providerPaymentId: intent?.providerPaymentId ?? null,
    });
    if (holding.priceWarning && holding.sellingPricePaise) {
      await this.holdingPriceWarning({ holdingId, artworkId: holding.artworkId, aggregatorId: holding.aggregatorId, sellingPricePaise: holding.sellingPricePaise, offerSellingPricePaise: null });
    }
  }

  /**
   * Consignment-dispatch confirmation. Fires AFTER shiprocket-booking
   * has stamped the delivery challan + booked the courier pickup for
   * the artist→aggregator inbound leg (`bookInboundShipment`).
   *
   * Sends two distinct messages: one to the artist (prepare-the-piece
   * checklist + delivery challan attached) and one to the aggregator
   * (receive-the-piece checklist + challan attached). Idempotent via
   * the holding id in the key.
   *
   * Renderer for the attached challan is pulled on demand so this
   * module stays decoupled from the PDF renderer's Nest wiring.
   */
  async consignmentDispatched(input: {
    holdingId: string;
  }) {
    const holding = await this.read<AggregatorHoldingDoc>(
      Collections.aggregatorHoldings,
      input.holdingId,
    );
    if (!holding?.deliveryChallan) {
      this.logger.warn(
        `consignment mail skipped: holding ${input.holdingId} has no challan yet`,
      );
      return;
    }
    const artwork = await this.artwork(holding.artworkId);
    if (!artwork?.artistId) return;
    const [artist, aggregator] = await Promise.all([
      this.user(artwork.artistId),
      this.user(holding.aggregatorId),
    ]);

    // Render the challan PDF once, attach to both recipients.
    const { renderDeliveryChallanPdf } = await import("../delivery-challan-pdf.ts");
    const snap = holding.deliveryChallan;
    const pdf = await renderDeliveryChallanPdf({
      ...snap,
      challanDate: snap.challanDate.toDate(),
      returnDeadline: snap.returnDeadline?.toDate() ?? null,
      currentDeadline: snap.currentDeadline?.toDate() ?? null,
      ewayBill: {
        number: snap.ewayBill.number,
        generatedAt: snap.ewayBill.generatedAt?.toDate() ?? null,
        validUntil: snap.ewayBill.validUntil?.toDate() ?? null,
      },
    });
    const challanAttachment = {
      filename: `delivery-challan-${snap.number.replace(/\//g, "-")}.pdf`,
      content: pdf,
      contentType: "application/pdf",
    };

    const sizeText = buildSizeText(artwork);
    // Artist CTA points to their own dashboard entry (not the public
    // marketplace page) — the email tells the artist their piece has
    // been reserved, and the next action is preparing the artwork,
    // which happens through the dashboard.
    const artworkUrl = `${this.ctx.site}/dashboard/artworks/${holding.artworkId}`;

    if (artist?.email) {
      // Path B — Display Through Aggregators. Attached alongside the
      // delivery challan so the artist has every document + the
      // preparation guide in a single email.
      const pathBHandout = handoutAttachment("display-aggregator-pathB");
      await this.deliver(
        `consignment-artist/${input.holdingId}`,
        artist.email,
        T.artistConsignmentReservedAggregator(
          {
            artworkId: holding.artworkId,
            title: artwork.title,
            artistName: artist.name,
            medium: artwork.medium ?? null,
            sizeText,
            listedPricePaise: holding.displayPricePaise,
            artworkUrl,
          },
          this.ctx,
        ),
        [challanAttachment, pathBHandout],
      );
    }
    if (aggregator?.email) {
      await this.deliver(
        `consignment-aggregator/${input.holdingId}`,
        aggregator.email,
        T.consignmentDispatchedAggregator(
          {
            artworkId: holding.artworkId,
            title: artwork.title,
            artistName: artist?.name ?? "the artist",
            medium: artwork.medium ?? null,
            sizeText,
            listedPricePaise: holding.displayPricePaise,
            aggregatorVenue: aggregator.name,
            challanNumber: snap.number,
            currentDeadline: snap.currentDeadline?.toDate() ?? null,
          },
          this.ctx,
        ),
        [challanAttachment],
      );
    }
  }

  /** An aggregator priced a piece far above GalleryZone's offer. Allowed (client, 30 Sep 2026: no limit), but GalleryZone is told. */
  async holdingPriceWarning(input: { holdingId: string; artworkId: string; aggregatorId: string; sellingPricePaise: number; offerSellingPricePaise: number | null }) {
    const [artwork, aggregator, admins] = await Promise.all([this.artwork(input.artworkId), this.user(input.aggregatorId), this.admins()]);
    await this.deliver(`holding-price-warning/${input.holdingId}`, admins, T.holdingPriceWarning({ title: artwork?.title ?? "an artwork", aggregatorName: aggregator?.name ?? "An aggregator", sellingPricePaise: input.sellingPricePaise, offerPaise: input.offerSellingPricePaise, artworkId: input.artworkId }, this.ctx));
  }

  /** An aggregator wants to keep a piece past its window. GalleryZone decides each time. */
  async holdingExtensionRequested(input: { holdingId: string; artworkId: string; aggregatorId: string; assurance: string; expiresAt: Date }) {
    const [artwork, aggregator, admins] = await Promise.all([this.artwork(input.artworkId), this.user(input.aggregatorId), this.admins()]);
    await this.deliver(`holding-extension-requested/${input.holdingId}/${input.expiresAt.getTime()}`, admins, T.holdingExtensionRequested({ title: artwork?.title ?? "an artwork", aggregatorName: aggregator?.name ?? "An aggregator", until: input.expiresAt, assurance: input.assurance, artworkId: input.artworkId }, this.ctx));
  }

  async holdingExtensionDecided(input: { holdingId: string; artworkId: string; aggregatorId: string; approved: boolean; newExpiresAt: Date | null; note: string | null }) {
    const [artwork, aggregator] = await Promise.all([this.artwork(input.artworkId), this.user(input.aggregatorId)]);
    if (!aggregator) return;
    await this.deliver(`holding-extension-decided/${input.holdingId}/${input.approved ? "yes" : "no"}`, aggregator.email, T.holdingExtensionDecided({ title: artwork?.title ?? "your piece", approved: input.approved, newUntil: input.newExpiresAt, note: input.note }, this.ctx));
  }

  /** The window ended and the piece moved on. The advance is released the same day. */
  async holdingPeriodEnded(input: { holdingId: string; artworkId: string; aggregatorId: string; advancePaise: number }) {
    const [artwork, aggregator] = await Promise.all([this.artwork(input.artworkId), this.user(input.aggregatorId)]);
    if (!aggregator) return;
    // Attach the 30-day-completion packaging SOP so the aggregator
    // has the full return-handoff checklist in the same email.
    const day30Handout = handoutAttachment("display-day-30");
    await this.deliver(
      `holding-period-ended/${input.holdingId}`,
      aggregator.email,
      T.holdingPeriodEnded({ title: artwork?.title ?? "your piece", advancePaise: input.advancePaise }, this.ctx),
      [day30Handout],
    );
  }

  /**
   * Day-20 reminder: the piece is 10 days away from the end of its
   * placement window. Fires once per holding (idempotency key on
   * holdingId alone). Payload mirrors holdingPeriodEnded so the
   * copy can reuse the holding + advance context.
   */
  async holdingDisplayDay20(input: { holdingId: string; artworkId: string; aggregatorId: string }) {
    const [artwork, aggregator] = await Promise.all([this.artwork(input.artworkId), this.user(input.aggregatorId)]);
    if (!aggregator) return;
    const day20Handout = handoutAttachment("display-day-20");
    await this.deliver(
      `holding-display-day-20/${input.holdingId}`,
      aggregator.email,
      T.holdingDisplayDay20({ title: artwork?.title ?? "your piece" }, this.ctx),
      [day20Handout],
    );
  }

  /** The aggregator sent an unsold piece back early. Both sides hear it. */
  async holdingReturned(holdingId: string, { recalled = false } = {}) {
    const holding = await this.read<AggregatorHoldingDoc>(Collections.aggregatorHoldings, holdingId);
    if (!holding) return;
    const artwork = await this.artwork(holding.artworkId);
    const [aggregator, artist] = await Promise.all([this.user(holding.aggregatorId), artwork ? this.user(artwork.artistId) : null]);
    const title = artwork?.title ?? "your piece";
    if (aggregator) await this.deliver(`holding-returned-aggregator/${holdingId}`, aggregator.email, (recalled ? T.holdingRecalled : T.holdingReturnedAggregator)({ title, advancePaise: holding.advanceAmountPaise }, this.ctx));
    if (artist) await this.deliver(`holding-returned-artist/${holdingId}`, artist.email, T.holdingReturnedArtist({ title, gallery: aggregator?.name ?? "A gallery" }, this.ctx));
  }

  /** The courier delivered a reserved piece to the gallery, which starts its display period. */
  async holdingArrived(holdingId: string) {
    const holding = await this.read<AggregatorHoldingDoc>(Collections.aggregatorHoldings, holdingId);
    if (!holding) return;
    const [aggregator, artwork] = await Promise.all([this.user(holding.aggregatorId), this.artwork(holding.artworkId)]);
    if (aggregator) await this.deliver(`holding-arrived/${holdingId}`, aggregator.email, T.holdingArrived({ title: artwork?.title ?? "Your reserved piece", until: holding.expiresAt.toDate() }, this.ctx));
  }

  async remittanceReminder(input: RemittanceReminder) {
    const u = await this.user(input.aggregatorId);
    if (u) await this.deliver(`remittance-${input.overdue ? "overdue" : "due"}/${input.saleId}`, u.email, T.remittanceReminder(input, this.ctx), undefined, { once: true });
  }

  async soldElsewhere(input: { penaltyId: string; artistId: string; title: string; amountPaise: number }) {
    const [artist, admins] = await Promise.all([this.user(input.artistId), this.admins()]);
    if (artist) await this.deliver(`sold-elsewhere/${input.penaltyId}`, artist.email, T.soldElsewhereArtist(input, this.ctx));
    await this.deliver(`sold-elsewhere-admin/${input.penaltyId}`, admins, T.soldElsewhereAdmin({ title: input.title, artistName: artist?.name ?? "An artist", amountPaise: input.amountPaise }, this.ctx));
  }

  async loanEnded(input: { transferId: string; artworkId: string; title: string; fromUserId: string | null; fromName: string; toEmail: string | null; toName: string }) {
    const owner = input.fromUserId ? await this.user(input.fromUserId) : null;
    const facts = { artworkId: input.artworkId, title: input.title, ownerName: input.fromName, borrowerName: input.toName };
    if (input.toEmail) await this.deliver(`loan-ended/${input.transferId}`, input.toEmail, T.loanEnded({ ...facts, forOwner: false }, this.ctx));
    if (owner) await this.deliver(`loan-ended-owner/${input.transferId}`, owner.email, T.loanEnded({ ...facts, forOwner: true }, this.ctx));
  }

  async settlementPaid(settlementId: string, reference: string | null) {
    const s = await this.read<SettlementDoc>(Collections.settlements, settlementId);
    const artist = s ? await this.user(s.artistId) : null;
    if (s && artist) await this.deliver(`settlement-paid/${settlementId}`, artist.email, T.settlementPaid({ amountPaise: s.artistAmountPaise, royalty: s.kind === "artist_royalty", reference }, this.ctx));
  }

  /** A sale at a gallery: the aggregator gets the record, the artist hears their piece sold. */
  async saleRecorded(saleId: string) {
    const sale = await this.read<AggregatorSaleDoc>(Collections.aggregatorSales, saleId);
    if (!sale) return;
    const [holding, artwork] = await Promise.all([this.read<AggregatorHoldingDoc>(Collections.aggregatorHoldings, sale.holdingId), this.artwork(sale.artworkId)]);
    const [aggregator, artist] = await Promise.all([holding ? this.user(holding.aggregatorId) : null, artwork ? this.user(artwork.artistId) : null]);
    const title = artwork?.title ?? "your piece";
    if (aggregator) {
      // Attach the Steps 7 & 8 handout — the post-sale handoff walk-
      // through (collect buyer, remit, close the ledger).
      const saleHandout = handoutAttachment("aggregator-sale-detail");
      await this.deliver(
        `sale-recorded-aggregator/${saleId}`,
        aggregator.email,
        T.saleRecordedAggregator({ title, soldPricePaise: sale.soldPricePaise, buyerName: sale.buyerName, cash: sale.paymentRoute === "cash_at_premises", remitBy: sale.remitDueAt?.toDate() ?? null }, this.ctx),
        [saleHandout],
      );
    }
    if (artist) await this.deliver(`sale-recorded-artist/${saleId}`, artist.email, T.saleRecordedArtist({ title, gallery: aggregator?.name ?? "A gallery" }, this.ctx));
  }

  async holdingReportFiled(report: HoldingReportRow) {
    await this.deliver(`holding-report-filed/${report.id}`, await this.admins(), T.holdingReportFiledAdmin({ title: report.artworkTitle, aggregatorName: report.aggregatorName, artistName: report.artistName, issueType: report.issueType, description: report.description }, this.ctx));
  }

  async holdingReportResolved(report: HoldingReportRow) {
    await this.deliver(`holding-report-resolved/${report.id}`, report.aggregatorEmail, T.holdingReportResolved({ title: report.artworkTitle, resolutionNote: report.resolutionNote }, this.ctx));
  }

  // ── Money in ──────────────────────────────────────────────────────────

  /** A receipt for a wallet top-up. Called from the browser's verify, the simulator and the webhook; the key is the top-up's. */
  async walletTopupReceived(topupId: string) {
    const topup = await this.read<WalletTopupDoc>(Collections.walletTopups, topupId);
    if (!topup || topup.status !== "paid") return;
    const user = await this.user(topup.userId);
    if (!user) return;
    await this.deliver(`topup-received/${topupId}`, user.email, T.walletTopupReceived({ amountPaise: topup.amountPaise, paidAt: topup.paidAt?.toDate() ?? new Date(), method: topup.method }, this.ctx));
  }

  async remittanceReceived(remittanceId: string) {
    const remittance = await this.read<AggregatorRemittanceDoc>(Collections.aggregatorRemittances, remittanceId);
    if (!remittance || remittance.status !== "paid") return;
    const user = await this.user(remittance.aggregatorId);
    if (!user) return;
    await this.deliver(`remittance-received/${remittanceId}`, user.email, T.remittanceReceived({ amountPaise: remittance.amountPaise, paidAt: remittance.paidAt?.toDate() ?? new Date(), saleCount: remittance.saleIds.length, method: remittance.method }, this.ctx));
  }

  /** The reservation was paid but couldn't be completed, and the money is going back. */
  async reservationRefunded(intentId: string) {
    const intent = await this.read<ReservationIntentDoc>(Collections.reservationIntents, intentId);
    if (!intent) return;
    const [aggregator, artwork] = await Promise.all([this.user(intent.aggregatorId), this.artwork(intent.artworkId)]);
    if (!aggregator) return;
    await this.deliver(`reservation-refunded/${intentId}`, aggregator.email, T.reservationRefunded({ title: artwork?.title ?? null, amountPaise: intent.totalPayablePaise }, this.ctx));
  }

  /** The automatic refund failed: somebody has paid and has nothing, so a person has to finish it. */
  async refundFailed(intentId: string, reason: string) {
    const intent = await this.read<ReservationIntentDoc>(Collections.reservationIntents, intentId);
    if (!intent) return;
    const [aggregator, admins] = await Promise.all([this.user(intent.aggregatorId), this.admins()]);
    await this.deliver(`refund-failed/${intentId}`, admins, T.refundFailedAdmin({ intentId, aggregatorName: aggregator?.name ?? intent.aggregatorId, amountPaise: intent.totalPayablePaise, reason }, this.ctx));
  }

  // ── Money out ─────────────────────────────────────────────────────────

  async withdrawalRequested(input: { withdrawalId: string; userId: string; amountPaise: number }) {
    const [user, admins] = await Promise.all([this.user(input.userId), this.admins()]);
    if (user) await this.deliver(`withdrawal-requested/${input.withdrawalId}`, user.email, T.withdrawalRequested({ amountPaise: input.amountPaise, role: user.role }, this.ctx));
    await this.deliver(`withdrawal-requested-admin/${input.withdrawalId}`, admins, T.withdrawalRequestedAdmin({ name: user?.name ?? input.userId, amountPaise: input.amountPaise }, this.ctx));
  }

  async withdrawalDecided(input: { withdrawalId: string; userId: string; amountPaise: number; approved: boolean }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(`withdrawal-${input.approved ? "approved" : "rejected"}/${input.withdrawalId}`, user.email, T.withdrawalDecided({ amountPaise: input.amountPaise, approved: input.approved, role: user.role }, this.ctx));
  }

  /** Oeuvre resale-royalty payout — fires separately from the marketplace
   *  withdrawal emails so copy + CTA point at .art pages. */
  async oeuvreWithdrawalRequested(input: { withdrawalId: string; userId: string; amountPaise: number }) {
    const [user, admins] = await Promise.all([this.user(input.userId), this.admins()]);
    if (user) {
      await this.deliver(
        `oeuvre-withdrawal-requested/${input.withdrawalId}`,
        user.email,
        T.oeuvreWithdrawalRequested({ amountPaise: input.amountPaise }, this.ctx),
      );
    }
    await this.deliver(
      `oeuvre-withdrawal-requested-admin/${input.withdrawalId}`,
      admins,
      T.oeuvreWithdrawalRequestedAdmin({ name: user?.name ?? input.userId, amountPaise: input.amountPaise }, this.ctx),
    );
  }

  async oeuvreWithdrawalDecided(input: { withdrawalId: string; userId: string; amountPaise: number; approved: boolean }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(
      `oeuvre-withdrawal-${input.approved ? "approved" : "rejected"}/${input.withdrawalId}`,
      user.email,
      T.oeuvreWithdrawalDecided({ amountPaise: input.amountPaise, approved: input.approved }, this.ctx),
    );
  }

  /** RazorpayX reported the payout reached the beneficiary. Includes
   *  the UTR for the user's records. Keyed deliver() so a RazorpayX
   *  retry of the processed webhook doesn't double-send. */
  async oeuvreWithdrawalPaid(input: { withdrawalId: string; userId: string; amountPaise: number; utr: string }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(
      `oeuvre-withdrawal-paid/${input.withdrawalId}`,
      user.email,
      T.oeuvreWithdrawalPaid({ amountPaise: input.amountPaise, utr: input.utr }, this.ctx),
    );
  }

  /** RazorpayX reported the payout failed (reversed by the beneficiary
   *  bank, rejected outright, or cancelled). The row has already been
   *  reversed in the ledger by markWithdrawalFailed. */
  async oeuvreWithdrawalFailed(input: { withdrawalId: string; userId: string; amountPaise: number; reason: string }) {
    const user = await this.user(input.userId);
    if (!user) return;
    await this.deliver(
      `oeuvre-withdrawal-failed/${input.withdrawalId}`,
      user.email,
      T.oeuvreWithdrawalFailed({ amountPaise: input.amountPaise, reason: input.reason }, this.ctx),
    );
  }

  // ── Support ───────────────────────────────────────────────────────────

  /**
   * A ticket used to vanish into a queue: the person who raised it got no
   * acknowledgement, and admins only saw it if they happened to open the queue.
   * The admins' copy replies to the requester, so support can just hit reply.
   */
  async supportTicketRaised(input: { ticketId: string; userId: string; subject: string; message: string }) {
    const [user, admins] = await Promise.all([this.user(input.userId), this.admins()]);
    if (user) await this.deliver(`support-ack/${input.ticketId}`, user.email, T.supportAck({ subject: input.subject, role: user.role }, this.ctx));
    await this.deliver(`support-new-admin/${input.ticketId}`, admins, T.supportNewAdmin({ subject: input.subject, message: input.message, name: user?.name ?? input.userId, email: user?.email ?? null, role: user?.role ?? null }));
  }

  // ── Orphan payment alert (operator-level) ────────────────────────────
  //
  // Razorpay captured money for an order that was already cancelled when
  // the webhook arrived. Admin needs to refund via the Razorpay dashboard
  // or reinstate the order; either way they need to see this NOW, not
  // through log archaeology. One mail per detection -- deliver's
  // idempotency key is the payment id.
  async orphanPaymentDetected(input: {
    orderId: string;
    customerId: string | null;
    artworkId: string | null;
    amountPaise: number;
    providerPaymentId: string | null;
    secondPayment?: boolean;
  }) {
    const admins = await this.admins();
    if (!admins.length) return;
    const key = `orphan-payment/${input.providerPaymentId ?? input.orderId}`;
    await this.deliver(
      key,
      admins,
      T.orphanPaymentAdmin(
        {
          orderId: input.orderId,
          customerId: input.customerId,
          artworkId: input.artworkId,
          amountPaise: input.amountPaise,
          providerPaymentId: input.providerPaymentId,
          secondPayment: input.secondPayment ?? false,
        },
        this.ctx,
      ),
    );
  }

  /** Every admin hears about a new sale (BH-13 item 3). */
  async newSale(input: { orderId: string; title: string; totalPaise: number }) {
    await this.deliver(`new-sale-admin/${input.orderId}`, await this.admins(), T.newSaleAdmin(input, this.ctx));
  }

  /**
   * A paid order that could not be completed (BH-02). Reads the order, so it
   * says how the refund actually went: the buyer hears once, the admins once
   * per refund state (a failure, then the retry that succeeds).
   */
  async paidConflict(orderId: string) {
    const order = await this.read<OrderDoc>(Collections.orders, orderId);
    if (!order || order.status !== "paid_conflict") return;
    const [buyer, artwork, admins] = await Promise.all([this.user(order.customerId), this.artwork(order.artworkId), this.admins()]);
    const input = { orderId, title: artwork?.title ?? "your artwork", amountPaise: order.totalPaise, reason: order.conflictReason ?? "" };
    if (buyer && order.refundStatus !== "not_required") {
      await this.deliver(`paid-conflict/${orderId}`, buyer.email, T.paidConflictBuyer(input, this.ctx));
    }
    const refundStatus = order.refundStatus ?? "pending";
    await this.deliver(
      `paid-conflict-admin/${orderId}-${refundStatus}`,
      admins,
      T.paidConflictAdmin({ ...input, refundStatus, providerRefundId: order.providerRefundId ?? null }, this.ctx),
    );
  }

  /** Any unexpected failure in a mail hook is logged here and never propagated. */
  swallow(label: string) {
    return (error: unknown) => this.logger.error(`${label}: ${String(error)}`);
  }

  /** A packed order has no courier coming (BH-13): somebody has to see it. */
  async courierBookingFailed(input: { orderId: string; reason: string }) {
    const order = await this.read<OrderDoc>(Collections.orders, input.orderId);
    const [artwork, admins] = await Promise.all([order ? this.artwork(order.artworkId) : null, this.admins()]);
    await this.deliver(`courier-booking-failed/${input.orderId}`, admins, T.courierBookingFailedAdmin({ ...input, title: artwork?.title ?? "an artwork" }, this.ctx));
  }

  // ── Oeuvre (galleryzone.art) ────────────────────────────────────────────

  /** First time a user opts into Oeuvre. Idempotency key includes the
   *  uid, so a re-enable (which is a no-op on the DB) doesn't resend. */
  async oeuvreEnabled(input: { uid: string }) {
    const user = await this.user(input.uid);
    if (!user) return;
    await this.deliver(`oeuvre-enabled/${input.uid}`, user.email, T.oeuvreEnabled({ name: user.name ?? "" }, this.ctx));
  }

  /** Sender initiated a transfer. Only the SENDER is emailed at this
   *  point — a "ready to accept" notice to the recipient doesn't go out
   *  until the sender has paid the 5% resale fee (fired from
   *  `oeuvreTransferFeePaid` below, triggered by the fee-verify
   *  endpoint + the Razorpay webhook).
   *
   *  Earlier, this dispatcher emailed the recipient with a "review and
   *  accept" CTA that pointed to a page where accept would 409 with
   *  "fee unpaid". That was a bad UX bug — surfaced 18 Dec 2026 by
   *  the resale royalty rollout. */
  async oeuvreTransferInitiated(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t) return;
    const [sender, art] = await Promise.all([
      this.user(t.fromUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    if (!sender) return;
    const title = art?.title ?? "your piece";
    const expiresAt = t.expiresAt.toDate();
    const recipientContact = t.toContact.email ?? t.toContact.phone ?? "the recipient";

    await this.deliver(
      `oeuvre-transfer-sent/${input.transferId}`,
      sender.email,
      T.oeuvreTransferSent({
        title,
        recipientContact,
        expiresAt,
        transferId: input.transferId,
        feeAmountPaise: t.feeAmountPaise ?? 0,
        givingPricePaise: t.givingPricePaise ?? 0,
      }, this.ctx),
    );
  }

  /** Sender captured the 5% resale fee. Now (and only now) do we loop
   *  the recipient in — ready-to-accept email, with an invite variant
   *  for someone without an Oeuvre account yet. Sender also gets a
   *  receipt confirming the split.
   *
   *  Fired from both the verify endpoint and the Razorpay webhook; the
   *  deliver() helper's keyed idempotency means a double-fire doesn't
   *  double-send. Safe to call even if the transfer has already moved
   *  past pending — deliver() scopes by the key per-address and the
   *  template isn't stage-sensitive. */
  async oeuvreTransferFeePaid(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t) return;
    const [sender, art] = await Promise.all([
      this.user(t.fromUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    const title = art?.title ?? "the artwork";
    const expiresAt = t.expiresAt.toDate();
    const recipientContact = t.toContact.email ?? t.toContact.phone ?? "the recipient";

    if (sender) {
      await this.deliver(
        `oeuvre-transfer-fee-paid-sender/${input.transferId}`,
        sender.email,
        T.oeuvreTransferFeePaidSender({
          title,
          recipientContact,
          feeAmountPaise: t.feeAmountPaise ?? 0,
          artistRoyaltyPaise: t.artistRoyaltyPaise ?? 0,
          platformFeePaise: t.platformFeePaise ?? 0,
          givingPricePaise: t.givingPricePaise ?? 0,
        }, this.ctx),
      );
    }

    if (t.toUserId) {
      const recipient = await this.user(t.toUserId);
      if (recipient) {
        await this.deliver(
          `oeuvre-transfer-received/${input.transferId}`,
          recipient.email,
          T.oeuvreTransferReceived({
            title,
            senderName: sender?.name ?? "A collector",
            expiresAt,
            transferId: input.transferId,
          }, this.ctx),
        );
      }
    } else if (t.toContact.email) {
      await this.deliver(
        `oeuvre-transfer-invite/${input.transferId}`,
        t.toContact.email,
        T.oeuvreTransferInvite({
          title,
          senderName: sender?.name ?? "A collector",
          expiresAt,
        }, this.ctx),
      );
    }
  }

  /** Recipient accepted — both parties hear. */
  async oeuvreTransferAccepted(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t || !t.toUserId) return;
    const [sender, recipient, art] = await Promise.all([
      this.user(t.fromUserId),
      this.user(t.toUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    const title = art?.title ?? "the artwork";
    if (sender && recipient) {
      await this.deliver(
        `oeuvre-transfer-accepted-sender/${input.transferId}`,
        sender.email,
        T.oeuvreTransferAcceptedSender({ title, recipientName: recipient.name ?? "The recipient" }, this.ctx),
      );
      await this.deliver(
        `oeuvre-transfer-accepted-recipient/${input.transferId}`,
        recipient.email,
        T.oeuvreTransferAcceptedRecipient({ title, senderName: sender.name ?? "The sender" }, this.ctx),
      );
    }
  }

  /** Recipient rejected — sender hears with their reason. */
  async oeuvreTransferRejected(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t || !t.toUserId) return;
    const [sender, recipient, art] = await Promise.all([
      this.user(t.fromUserId),
      this.user(t.toUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    const title = art?.title ?? "the artwork";
    if (sender) {
      await this.deliver(
        `oeuvre-transfer-rejected/${input.transferId}`,
        sender.email,
        T.oeuvreTransferRejected({
          title,
          recipientName: recipient?.name ?? "The recipient",
          reason: t.reason ?? "No reason given",
        }, this.ctx),
      );
    }
  }

  /** Sender cancelled a pending transfer — recipient is notified if
   *  they had an account AND their contact info was captured. */
  async oeuvreTransferCancelled(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t) return;
    const [sender, art] = await Promise.all([
      this.user(t.fromUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    if (!t.toUserId || !sender) return;
    const recipient = await this.user(t.toUserId);
    if (!recipient) return;
    await this.deliver(
      `oeuvre-transfer-cancelled/${input.transferId}`,
      recipient.email,
      T.oeuvreTransferCancelled({
        title: art?.title ?? "the artwork",
        senderName: sender.name ?? "The sender",
      }, this.ctx),
    );
  }

  /** 30-day window ran out before anyone decided. Both parties hear. */
  async oeuvreTransferExpired(input: { transferId: string }) {
    const t = await this.read<import("@galleryzone/db").OeuvreTransferDoc>(
      Collections.oeuvreTransfers,
      input.transferId,
    );
    if (!t) return;
    const [sender, art] = await Promise.all([
      this.user(t.fromUserId),
      this.read<import("@galleryzone/db").OeuvreArtworkDoc>(Collections.oeuvreArtworks, t.artworkId),
    ]);
    const recipient = t.toUserId ? await this.user(t.toUserId) : null;
    const title = art?.title ?? "the artwork";
    if (sender) {
      await this.deliver(
        `oeuvre-transfer-expired-sender/${input.transferId}`,
        sender.email,
        T.oeuvreTransferExpired({ title, counterpartName: recipient?.name ?? (t.toContact.email ?? "the recipient"), forSender: true }, this.ctx),
      );
    }
    if (recipient) {
      await this.deliver(
        `oeuvre-transfer-expired-recipient/${input.transferId}`,
        recipient.email,
        T.oeuvreTransferExpired({ title, counterpartName: sender?.name ?? "the sender", forSender: false }, this.ctx),
      );
    }
  }

  /** Owner submitted a piece for review — receipt to owner + nudge to admin. */
  async oeuvreSubmittedForReview(input: { artworkId: string }) {
    const art = await this.read<import("@galleryzone/db").OeuvreArtworkDoc>(
      Collections.oeuvreArtworks,
      input.artworkId,
    );
    if (!art) return;
    const owner = await this.user(art.ownerId);
    if (owner) {
      await this.deliver(
        `oeuvre-submitted/${input.artworkId}`,
        owner.email,
        T.oeuvreSubmittedForReview({ title: art.title }, this.ctx),
      );
    }
    const admins = await this.admins();
    await this.deliver(
      `oeuvre-submitted-admin/${input.artworkId}`,
      admins,
      T.oeuvreSubmittedForReviewAdmin(
        { title: art.title, ownerName: owner?.name ?? "A user", artworkId: input.artworkId },
        this.ctx,
      ),
    );
  }

  /** Admin approved — owner can now link NFC. */
  async oeuvreApproved(input: { artworkId: string }) {
    const art = await this.read<import("@galleryzone/db").OeuvreArtworkDoc>(
      Collections.oeuvreArtworks,
      input.artworkId,
    );
    if (!art) return;
    const owner = await this.user(art.ownerId);
    if (!owner) return;
    await this.deliver(
      `oeuvre-approved/${input.artworkId}`,
      owner.email,
      T.oeuvreApproved({ title: art.title }, this.ctx),
    );
  }

  /** Admin rejected — owner edits + resubmits. */
  async oeuvreRejected(input: { artworkId: string }) {
    const art = await this.read<import("@galleryzone/db").OeuvreArtworkDoc>(
      Collections.oeuvreArtworks,
      input.artworkId,
    );
    if (!art) return;
    const owner = await this.user(art.ownerId);
    if (!owner) return;
    await this.deliver(
      `oeuvre-rejected/${input.artworkId}/${art.reviewedAt?.toMillis() ?? "x"}`,
      owner.email,
      T.oeuvreRejected({ title: art.title, reason: art.rejectReason ?? "No reason given" }, this.ctx),
    );
  }
}

function buildSizeText(artwork: ArtworkDoc): string | null {
  return (artwork.dimensions ?? "").trim() || null;
}
