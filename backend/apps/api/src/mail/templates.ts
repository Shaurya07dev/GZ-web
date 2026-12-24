// Every GalleryZone email, as a pure function: facts in, { subject, layout } out.
//
// Nothing here reads the database or sends anything, which is what lets the
// preview script and the check render every email with sample data, and lets
// the catalogue at the bottom be the single list of what the platform says to
// whom. emails.ts looks the facts up and sends; this file only writes.
//
// Writing rules: say what happened first, then what happens next, in plain
// words. Money in rupees, dates as "1 November 2026". Only claim what the
// code does (for example a held payout is not mentioned, because nothing in
// the platform holds one). Plain strings are text and are escaped once at
// render; use rich`...` with strong() for emphasis.

import type { OrderStatus } from "@galleryzone/domain";
import type { Audience, Layout, RenderContext } from "./layout.ts";
import { rich, strong } from "./rich.ts";
import { wa, type WhatsAppContent } from "./whatsapp-messages.ts";

export type Ctx = RenderContext;

/**
 * security: account safety, always sent. transactional: a record of something
 * that happened or a decision, always sent. reminder: a nudge; the user can
 * switch the opt-out ones off.
 */
export type Category = "security" | "transactional" | "reminder";

export interface Content {
  subject: string;
  category: Category;
  layout: Layout;
  /** The WhatsApp message for the same event. Absent: this one is never sent on WhatsApp (docs/NOTIFICATIONS.md says why). */
  whatsapp?: WhatsAppContent | undefined;
  /** Where a reply should go when it is not the support address. */
  replyTo?: string;
}

export function inr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function longDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

const first = (name: string): string => name.trim().split(/\s+/)[0] || name;
const q = (title: string): string => `“${title}”`;
/** Artwork titles can be long; a subject line cannot. */
const short = (title: string, max = 60): string => (title.length > max ? `${title.slice(0, max - 1).trimEnd()}…` : title);

export function audienceOf(role: string): Audience {
  return role === "customer" ? "collector" : role === "artist" || role === "aggregator" || role === "admin" ? role : "anyone";
}

/** Where each kind of account lands to see its own pieces. */
function collectionPath(role: string): string {
  return role === "artist" ? "/dashboard/coa-nfc" : role === "aggregator" ? "/aggregator/collection" : "/account/collection";
}
function profilePath(role: string): string {
  return role === "aggregator" ? "/aggregator/profile" : "/dashboard/profile";
}
function earningsPath(role: string): string {
  return role === "aggregator" ? "/aggregator/earnings" : "/dashboard/earnings";
}

// ── Account and security ────────────────────────────────────────────────

export function welcome(i: { name: string; role: string; verifyUrl: string | null }, c: Ctx): Content {
  const roleLine: Record<string, string> = {
    artist: "You can now list your work, sign the artist agreement and start selling.",
    aggregator: "You can now browse the catalogue and reserve pieces for display.",
    customer: "You can now collect original artworks with a verifiable provenance record.",
  };
  const hello = first(i.name);
  return {
    subject: `Welcome to GalleryZone, ${hello}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      preheader: i.verifyUrl ? "Confirm your email to finish setting up." : "Your account is ready.",
      heading: `Welcome, ${hello}`,
      paragraphs: [`Your GalleryZone account is ready. ${roleLine[i.role] ?? ""}`.trim(), ...(i.verifyUrl ? ["Please confirm your email address so we can reach you about orders and your account."] : [])],
      cta: i.verifyUrl ? { label: "Confirm my email", url: i.verifyUrl } : { label: "Open GalleryZone", url: c.site },
    },
  };
}

/** The link sent again on request. Not the welcome: a second welcome would be a strange thing to receive. */
export function verifyEmail(i: { role: string; verifyUrl: string }): Content {
  return {
    subject: "Confirm your email address",
    category: "security",
    layout: {
      audience: audienceOf(i.role),
      heading: "Confirm your email address",
      paragraphs: ["Use the button below to confirm this address for your GalleryZone account. We use it to reach you about orders and your account."],
      cta: { label: "Confirm my email", url: i.verifyUrl },
      footnote: "If you didn't ask for this, you can ignore this email.",
    },
  };
}

export function passwordReset(i: { name: string | null; resetUrl: string }): Content {
  return {
    subject: "Reset your GalleryZone password",
    category: "security",
    layout: {
      audience: "anyone",
      preheader: "This link works once and expires in an hour.",
      heading: "Reset your password",
      paragraphs: [`Hi${i.name ? ` ${first(i.name)}` : ""}, someone asked to reset the password for this account. If that was you, choose a new one below.`, "If you didn't ask for this, you can ignore this email. Your password stays the same."],
      cta: { label: "Choose a new password", url: i.resetUrl },
      footnote: "The link works once and expires after one hour.",
    },
  };
}

/**
 * Six-digit code sent during email sign-up. The code lives in [db/otp.ts] as
 * a one-time, 10-minute-TTL record; this mail is only its delivery. The
 * template deliberately shows the code in both the subject preheader and
 * the body so a glance at the inbox is enough on a phone.
 */
export function signupEmailOtp(i: { code: string; name: string | null }): Content {
  return {
    subject: `Your GalleryZone verification code is ${i.code}`,
    category: "security",
    layout: {
      audience: "anyone",
      preheader: `Code: ${i.code} (valid 10 minutes)`,
      heading: "Confirm your email",
      paragraphs: [
        `Hi${i.name ? ` ${first(i.name)}` : ""}, use this six-digit code to confirm your email on GalleryZone:`,
        rich`${strong(i.code)}`,
        "The code is valid for 10 minutes. Don't share it — GalleryZone will never ask you for it.",
      ],
      footnote: "If you didn't ask to sign up, you can ignore this email.",
    },
  };
}

/**
 * Six-digit code sent for password reset. Replaces the old link-based reset:
 * the user types the code into our own screen and chooses a new password
 * there, so a leaked link isn't a password change on its own.
 */
export function passwordResetOtp(i: { code: string; name: string | null }): Content {
  return {
    subject: `Your GalleryZone password reset code is ${i.code}`,
    category: "security",
    layout: {
      audience: "anyone",
      preheader: `Code: ${i.code} (valid 10 minutes)`,
      heading: "Reset your password",
      paragraphs: [
        `Hi${i.name ? ` ${first(i.name)}` : ""}, someone asked to reset the password on this GalleryZone account. If it was you, enter this six-digit code on the reset screen to choose a new password:`,
        rich`${strong(i.code)}`,
        "The code is valid for 10 minutes. If it wasn't you, ignore this email — your password stays the same.",
      ],
      footnote: "GalleryZone will never ask you for this code.",
    },
  };
}

export function accountStatus(i: { status: string; role: string }): Content | null {
  const copy: Record<string, { subject: string; heading: string; body: string }> = {
    suspended: { subject: "Your account has been suspended", heading: "Your account is suspended", body: "You won't be able to sign in while this is in place. Reply to this email if you think it's a mistake and we'll take another look." },
    blocked: { subject: "Your account has been blocked", heading: "Your account is blocked", body: "Access has been withdrawn. Reply to this email if you believe this is an error." },
    active: { subject: "Your account is active again", heading: "Welcome back", body: "Your account has been restored and you can sign in as normal." },
  };
  const k = copy[i.status];
  if (!k) return null;
  return { whatsapp: i.status === "active" ? wa("account_restored") : wa("account_suspended", i.status), subject: k.subject, category: "security", layout: { audience: audienceOf(i.role), heading: k.heading, paragraphs: [k.body] } };
}

/** A changed payout destination is the classic account-takeover payload: the real owner has to hear about it. */
export function bankAccountChanged(i: { maskedAccount: string | null; role: string }, c: Ctx): Content {
  return {
    whatsapp: wa("bank_changed", i.maskedAccount ?? "removed"),
    subject: "Your payout account was changed",
    category: "security",
    layout: {
      audience: audienceOf(i.role),
      preheader: "If this wasn't you, tell us straight away.",
      heading: "Your payout account was changed",
      paragraphs: [
        i.maskedAccount ? rich`Payouts will now go to the account ending ${strong(i.maskedAccount.replace(/^[•*\s]+/, ""))}.` : "The bank account on your profile has been removed, so payouts are on hold until you add one.",
        rich`${strong("If you didn't do this, reply to this email straight away")} and we'll freeze payouts while we look into it.`,
      ],
      cta: { label: "Check my profile", url: `${c.site}${profilePath(i.role)}` },
    },
  };
}

export function deactivationRequested(i: { role: string }): Content {
  return {
    whatsapp: wa("account_request_received", "deactivate"),
    subject: "We've received your deactivation request",
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your request is with us",
      paragraphs: ["We'll review it and come back to you. Anything still in progress (a live listing, a piece with a gallery, an unpaid settlement) has to be closed out before an account can be deactivated."],
    },
  };
}

export function deactivationRequestedAdmin(i: { name: string; reason: string }, c: Ctx): Content {
  return {
    subject: `Deactivation requested by ${i.name}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "Deactivation request",
      paragraphs: [rich`${strong(i.name)} asked to deactivate their account.`],
      note: { label: "Reason given", text: i.reason },
      cta: { label: "Review the request", url: `${c.site}/admin/moderation/deactivations` },
    },
  };
}

/**
 * Formal account-deletion confirmation. Sent when admin approves a user-
 * initiated deletion request; verbatim from client, 7 Dec 2026 — the
 * long-form support-style copy fits the Indian DPDP Act 2023 "formal
 * written request" expectation better than our shorter deactivation note.
 * Soft-delete only: transaction records are retained for the tax-law
 * 8-year window per Section 194-O; the "permanent deletion" wording
 * refers to PII (name, email, phone, address, KYC) being scrubbed.
 */
export function accountDeletionConfirmed(i: { name: string; email: string; phone: string | null; role: string }): Content {
  const phoneLine = i.phone ? `\n    •    Registered Phone Number: ${i.phone}` : "";
  return {
    whatsapp: wa("account_closed", "deleted"),
    subject: "Your GalleryZone account deletion has been processed",
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Account deletion confirmed",
      paragraphs: [
        "Dear GalleryZone User,",
        "We're writing to confirm that the permanent deletion of your GalleryZone account and all associated personal data has been processed, in accordance with our Privacy Policy and the Digital Personal Data Protection Act, 2023.",
        `Account details for your records:
    •    Full Name: ${i.name}
    •    Registered Email Address: ${i.email}${phoneLine}`,
        "Note on retained records: by law, we retain anonymised transaction records (orders, settlements, invoices) for the statutory period of 8 years under Section 194-O of the Income Tax Act. These records no longer carry your personal identifiers. All profile information, contact details, and KYC documentation have been removed from our active systems.",
        "If this deletion was made in error, or if you'd like to re-open an account with GalleryZone in future, please write to us at the address below within 30 days — after that, no restoration is possible.",
        "Thank you for having been part of GalleryZone.",
        "Best regards,\nGalleryZone Support Team",
      ],
    },
  };
}

export function deactivationDecided(i: { approved: boolean; note?: string | undefined; role: string }): Content {
  return {
    whatsapp: i.approved ? wa("account_closed", "deactivated") : wa("account_request_declined", "deactivate"),
    subject: i.approved ? "Your account has been deactivated" : "We couldn't deactivate your account yet",
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: i.approved ? "Your account is deactivated" : "Your deactivation is on hold",
      paragraphs: [i.approved ? "Your account is closed. Your provenance records stay intact: every certificate you issued remains verifiable, because collectors rely on them." : "We can't close the account yet. Usually that means something is still open: a live listing, a piece out with a gallery, or an unsettled balance."],
      ...(i.note ? { note: { label: "Note from the reviewer", text: i.note } } : {}),
    },
  };
}

// ── Artworks (artists) ──────────────────────────────────────────────────

export function artworkSubmitted(i: { title: string }, c: Ctx): Content {
  return {
    whatsapp: wa("artwork_submitted", i.title),
    subject: `${q(short(i.title))} is in review`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork is in review",
      paragraphs: [`${q(i.title)} has been submitted. Our team reviews every piece before it goes live, and you'll get an email as soon as it's listed.`],
      cta: { label: "View my artworks", url: `${c.site}/dashboard/artworks` },
    },
  };
}

export function artworkSubmittedAdmin(i: { title: string; artistName: string }, c: Ctx): Content {
  return {
    subject: `Review: ${q(short(i.title))} by ${i.artistName}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "New artwork awaiting approval",
      paragraphs: [rich`${strong(i.artistName)} submitted ${q(i.title)}.`],
      cta: { label: "Open the review queue", url: `${c.site}/admin/moderation/artworks` },
    },
  };
}

export function artworkApproved(i: { title: string; artworkId: string; certificateNumber: string | null }, c: Ctx): Content {
  return {
    whatsapp: wa("artwork_live", i.title),
    subject: `${q(short(i.title))} is now live`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork is live on the marketplace",
      paragraphs: [`${q(i.title)} has been approved and is now listed.`],
      ...(i.certificateNumber ? { details: [["Certificate of Authenticity", i.certificateNumber] as [string, string]] } : {}),
      cta: { label: "See the listing", url: `${c.site}/marketplace/${i.artworkId}` },
    },
  };
}

export function artworkRejected(i: { title: string; artworkId: string; reason: string }, c: Ctx): Content {
  return {
    whatsapp: wa("artwork_returned", i.title, i.reason),
    subject: `${q(short(i.title))} needs changes`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork was returned",
      paragraphs: [`${q(i.title)} wasn't approved this time. The reviewer's note is below. You can edit the piece and submit it again.`],
      note: { label: "Reviewer's note", text: i.reason },
      cta: { label: "Edit the artwork", url: `${c.site}/dashboard/artworks/${i.artworkId}/edit` },
    },
  };
}

/** An admin pulling a live piece off the marketplace used to be entirely silent. */
export function artworkDelisted(i: { title: string; reason?: string | undefined }, c: Ctx): Content {
  return {
    whatsapp: wa("artwork_delisted", i.title),
    subject: `${q(short(i.title))} has been delisted`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork was removed from the marketplace",
      paragraphs: [`${q(i.title)} is no longer visible to buyers. It stays in your dashboard, and nothing about your certificate or provenance record changes.`],
      ...(i.reason ? { note: { label: "Reason given", text: i.reason } } : {}),
      cta: { label: "Open my artworks", url: `${c.site}/dashboard/artworks` },
    },
  };
}

/** A tag that was linked but never locked. 48 hours, 5 days and 7 days
 *  after linking, or when an admin chases it by hand. (Client added the
 *  5-day middle reminder 9 Dec 2026 to catch artists who missed the first
 *  two before the piece ships.) */
export function nfcLockReminder(i: { title: string; stage: "48h" | "5d" | "7d" | "nudge"; linked: boolean }, c: Ctx): Content {
  const cta = { label: "See my pieces", url: `${c.site}/dashboard/coa-nfc` };
  if (i.stage === "nudge") {
    return {
      whatsapp: wa("nfc_reminder", i.title),
      subject: `GalleryZone is waiting on the NFC tag for ${q(short(i.title))}`,
      category: "reminder",
      layout: {
        audience: "artist",
        heading: "We're waiting on your NFC tag",
        paragraphs: [`${q(i.title)} can't be dispatched until its NFC tag is ${i.linked ? "locked" : "linked and locked"}.`, "Open the GalleryZone app, choose the piece and tap the chip. If the chip failed or you need a fresh one, reply to this email."],
        cta,
      },
    };
  }
  const since =
    i.stage === "48h" ? "two days ago" : i.stage === "5d" ? "five days ago" : "a week ago";
  const heading =
    i.stage === "48h"
      ? "One step left on your NFC tag"
      : i.stage === "5d"
        ? "Your tag has been waiting five days"
        : "Your tag is still not locked";
  return {
    whatsapp: wa("nfc_reminder", i.title),
    subject: `Lock the NFC tag on ${q(short(i.title))}`,
    category: "reminder",
    layout: {
      audience: "artist",
      preheader: "A linked tag that isn't locked can be rewritten, and the piece can't ship until it is.",
      heading,
      paragraphs: [
        `The NFC tag on ${q(i.title)} was linked ${since} but has not been locked. Until it is, anyone with a phone could rewrite the chip to point somewhere else.`,
        "Locking makes the chip read-only for good, and a piece can't be dispatched to a buyer or a gallery until it's done. Open the GalleryZone app, choose the piece and tap the chip once more.",
      ],
      cta,
      footnote: "Locking is permanent. If the chip failed or you need a fresh one, contact support before locking.",
    },
  };
}

export function physicalCoaRequested(i: { title: string; requestedByName: string }, c: Ctx): Content {
  return {
    whatsapp: wa("certificate_requested", i.title, i.requestedByName),
    subject: `Physical certificate requested for ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "A collector wants the printed certificate",
      paragraphs: [`${i.requestedByName} has requested the physical Certificate of Authenticity for ${q(i.title)}. Print it from your dashboard, sign it, and mark it dispatched with the courier reference.`],
      cta: { label: "Open certificate requests", url: `${c.site}/dashboard/coa-nfc` },
    },
  };
}

/** The other half of the request: the person who asked now hears it is on its way. */
export function physicalCoaDispatched(i: { title: string; courierRef: string | null; role: string }, c: Ctx): Content {
  return {
    whatsapp: wa("certificate_sent", i.title, i.courierRef ?? "not given"),
    subject: `Your certificate for ${q(short(i.title))} is on its way`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your printed certificate is on its way",
      paragraphs: [`The artist has signed and sent the physical Certificate of Authenticity for ${q(i.title)}.`],
      ...(i.courierRef ? { details: [["Courier reference", i.courierRef] as [string, string]] } : {}),
      cta: { label: "See my collection", url: `${c.site}${collectionPath(i.role)}` },
    },
  };
}

export function blogDecided(i: { title: string; approved: boolean; note: string | null; slug: string }, c: Ctx): Content {
  return {
    whatsapp: wa(i.approved ? "blog_published" : "blog_returned", i.title),
    subject: i.approved ? `Your post ${q(short(i.title))} is published` : `Your post ${q(short(i.title))} needs changes`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: i.approved ? "Your blog post is published" : "Your blog post was returned",
      paragraphs: [i.approved ? `${q(i.title)} has been approved and is now live on the GalleryZone blog.` : `${q(i.title)} wasn't approved this time. You can edit it and submit it again.`],
      ...(!i.approved && i.note ? { note: { label: "Reviewer's note", text: i.note } } : {}),
      cta: i.approved ? { label: "Read it", url: `${c.site}/blogs/${i.slug}` } : { label: "Open my posts", url: `${c.site}/dashboard/blogs` },
    },
  };
}

export function externalSaleFeeDecided(i: { title: string; amountPaise: number; waived: boolean; note?: string | undefined }, c: Ctx): Content {
  return {
    whatsapp: wa("external_fee_decided", i.title, inr(i.amountPaise), i.waived ? "waived" : "confirmed"),
    subject: i.waived ? `Fee waived: ${q(short(i.title))}` : `External-sale fee confirmed: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: i.waived ? "We've waived this fee" : "Your external-sale fee is confirmed",
      paragraphs: [i.waived ? rich`The ${strong(inr(i.amountPaise))} fee on ${q(i.title)} has been waived. Nothing is owed.` : rich`The fee for selling ${q(i.title)} away from GalleryZone is ${strong(inr(i.amountPaise))}. It comes off your next settlement.`],
      ...(i.note ? { note: { label: "Note from the reviewer", text: i.note } } : {}),
      cta: { label: "View my earnings", url: `${c.site}/dashboard/earnings` },
    },
  };
}

// ── Orders (collectors, and the artist who sold) ────────────────────────

export function orderPaidBuyer(i: { orderId: string; title: string; totalPaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("order_placed", i.title, inr(i.totalPaise)),
    subject: `Order confirmed: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: `We've received ${inr(i.totalPaise)}.`,
      heading: "Thank you, your order is confirmed",
      paragraphs: ["We've received your payment. Ownership has been recorded in the artwork's provenance passport under your name, and we'll email you when it ships."],
      details: [
        ["Artwork", i.title],
        ["Amount paid", inr(i.totalPaise)],
      ],
      cta: { label: "View my order", url: `${c.site}/account/orders/${i.orderId}` },
    },
  };
}

interface OrderStatusInput {
  orderId: string;
  title: string;
  status: OrderStatus;
  carrier?: string | null | undefined;
  estimatedDays?: number | null | undefined;
}

/**
 * Keyed to the real OrderStatus values. "pending" and "paid" are deliberately
 * absent: the payment emails already cover that moment.
 */
export function orderStatusBuyer(i: OrderStatusInput, c: Ctx): Content | null {
  const url = `${c.site}/account/orders/${i.orderId}`;
  const cta = { label: "View my order", url };
  const audience: Audience = "collector";
  const piece = ["Artwork", i.title] as [string, string];
  switch (i.status) {
    case "confirmed":
      return { whatsapp: wa("order_confirmed", i.title), subject: `Order confirmed: ${q(short(i.title))}`, category: "transactional", layout: { audience, heading: "Your order is confirmed", paragraphs: ["We've confirmed your order with the artist. The next step is packing, and we'll email you when it's on its way."], details: [piece], cta } };
    case "packed":
      return { whatsapp: wa("order_packed", i.title), subject: `${q(short(i.title))} is packed and ready`, category: "transactional", layout: { audience, heading: "Packed and ready to ship", paragraphs: ["The artist has packed your piece. It hands over to the courier next, and you'll get a note the moment it moves."], details: [piece], cta } };
    case "transit": {
      const rows: Array<[string, string]> = [piece];
      if (i.carrier) rows.push(["Courier", i.carrier]);
      if (i.estimatedDays) rows.push(["Courier's estimate", `about ${i.estimatedDays} day${i.estimatedDays === 1 ? "" : "s"}`]);
      return { whatsapp: wa("order_shipped", i.title, i.carrier ?? "our courier"), subject: `${q(short(i.title))} is on its way`, category: "transactional", layout: { audience, heading: "Your artwork is on its way", paragraphs: ["The piece has been handed to the courier and is on its way to you. We'll confirm once it's delivered."], details: rows, cta } };
    }
    case "delivered":
      return { whatsapp: wa("order_delivered", i.title), subject: `${q(short(i.title))} has arrived`, category: "transactional", layout: { audience, heading: "Your artwork has arrived", paragraphs: ["It was marked delivered, and its certificate and provenance passport are in your account. Tap the NFC chip on the back of the piece with your phone to open the passport: the record that it's authentic and that it belongs to you."], details: [piece], cta: { label: "Open my order", url } } };
    case "cancelled":
      return { whatsapp: wa("order_cancelled", i.title), subject: `Order cancelled: ${q(short(i.title))}`, category: "transactional", layout: { audience, heading: "Your order was cancelled", paragraphs: ["This order has been cancelled. If you were charged, the refund is on its way to the original payment method."], details: [piece], cta } };
    default:
      return null;
  }
}

/** Only the stages that are the artist's to act on, or to know about. */
export function orderStatusArtist(i: OrderStatusInput, c: Ctx): Content | null {
  const audience: Audience = "artist";
  const cta = { label: "Open my orders", url: `${c.site}/dashboard/orders` };
  const piece = ["Artwork", i.title] as [string, string];
  switch (i.status) {
    case "confirmed":
      return { whatsapp: wa("sale_confirmed", i.title), subject: `Order confirmed: ${q(short(i.title))}, your sale`, category: "transactional", layout: { audience, heading: "Your order is confirmed", paragraphs: ["Please pack the piece to the standard in your agreement and mark it packed in your dashboard."], details: [piece], cta } };
    case "transit":
      return { whatsapp: wa("sale_shipped", i.title), subject: `${q(short(i.title))} is on its way, your sale`, category: "transactional", layout: { audience, heading: "Your artwork is in transit", paragraphs: ["The piece you sold is in transit to its new owner."], details: [piece], cta } };
    case "delivered":
      return { whatsapp: wa("sale_delivered", i.title), subject: `${q(short(i.title))} was delivered, your sale`, category: "transactional", layout: { audience, heading: "Delivered", paragraphs: ["The piece has been delivered. Your settlement is released to you after the return window closes."], details: [piece], cta } };
    case "cancelled":
      return { whatsapp: wa("sale_cancelled", i.title), subject: `Order cancelled: ${q(short(i.title))}, your sale`, category: "transactional", layout: { audience, heading: "Your order was cancelled", paragraphs: ["This order was cancelled, so the piece returns to the marketplace."], details: [piece], cta } };
    default:
      return null;
  }
}

/** The buyer got as far as the gateway and it didn't go through. Nothing was said, so the cart just died. */
export function paymentFailed(i: { orderId: string; title: string; totalPaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("payment_failed", i.title, inr(i.totalPaise)),
    subject: `Your payment for ${q(short(i.title))} didn't go through`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "That payment didn't go through",
      paragraphs: [rich`Your payment of ${strong(inr(i.totalPaise))} for ${q(i.title)} was not completed, so the order hasn't been placed and you haven't been charged.`, "The piece is still available. It's an original, so it stays available only until someone else buys it."],
      cta: { label: "Try again", url: `${c.site}/account/orders/${i.orderId}` },
    },
  };
}

/** Opt-out reminder. One per cart entry; nothing fires it yet (it needs a scheduled job and an owner's go-ahead). */
export function abandonedCart(i: { title: string; extraCount: number }, c: Ctx): Content {
  const extra = i.extraCount > 0 ? ` and ${i.extraCount} other piece${i.extraCount > 1 ? "s" : ""}` : "";
  return {
    whatsapp: wa("cart_reminder", i.title),
    subject: `Still thinking about ${q(short(i.title))}?`,
    category: "reminder",
    layout: {
      audience: "collector",
      heading: "Your cart is waiting",
      paragraphs: [`You added ${q(i.title)}${extra} to your cart but didn't check out.`, "Each piece on GalleryZone is an original: once someone else buys it, it's gone. Pick up where you left off whenever you're ready."],
      cta: { label: "Return to my cart", url: `${c.site}/cart` },
      reason: "You're getting this reminder because you have items in your cart. You can turn cart reminders off in your account settings.",
    },
  };
}

// ── Ownership transfers ─────────────────────────────────────────────────

export function transferInvite(
  i: { transferId: string; toName: string; fromName: string; title: string; kind: string; givingPricePaise: number | null },
  c: Ctx,
): Content {
  const ownership = i.kind === "ownership";
  const priced = ownership && (i.givingPricePaise ?? 0) > 0;
  const what = ownership ? "transfer ownership of" : "lend for display";
  const priceLine = priced
    ? rich`${strong(i.fromName)} is transferring it to you for ${strong(inr(i.givingPricePaise!))}. If you confirm, ${i.fromName} pays the GalleryZone platform fee (5% of that price, with GST) and ownership passes to you.`
    : null;
  return {
    whatsapp: wa("transfer_invite", i.title, i.fromName, ownership ? "transfer" : "lend"),
    subject: `${i.fromName} wants to ${what} ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "anyone",
      heading: `A ${ownership ? "transfer" : "display loan"} is waiting for you`,
      paragraphs: [
        rich`${strong(i.fromName)} wants to ${what} ${q(i.title)} to you (${i.toName}).`,
        ...(priceLine ? [priceLine] : []),
        "Sign in with this email address to accept or decline. Once accepted, the artwork's provenance passport records the change.",
      ],
      cta: { label: "Review the transfer", url: `${c.site}/transfer/${i.transferId}` },
      reason: `You're getting this because ${i.fromName} entered this email address on GalleryZone.`,
    },
  };
}

/**
 * The recipient confirmed; the SENDER now owes the 5% fee before title
 * passes. The email names what they pay and sends them to the pay screen.
 */
export function transferFeeDue(
  i: { transferId: string; title: string; toName: string; givingPricePaise: number; feeTotalPaise: number; role: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("transfer_fee_due", i.title, i.toName, inr(i.feeTotalPaise)),
    subject: `${i.toName} accepted ${q(short(i.title))} — pay the transfer fee to finish`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "One step left — pay the transfer fee",
      paragraphs: [
        rich`${strong(i.toName)} confirmed the transfer of ${q(i.title)} at ${strong(inr(i.givingPricePaise))}.`,
        rich`Ownership passes once you pay the GalleryZone platform fee of ${strong(inr(i.feeTotalPaise))} (5% of the giving price plus 18% GST — 2% goes to the artist as royalty, 3% to GalleryZone).`,
      ],
      cta: { label: "Pay the transfer fee", url: `${c.site}/account/transfers/${i.transferId}/pay` },
    },
  };
}

export function transferAccepted(i: { artworkId: string; title: string; toName: string; kind: string; role: string }, c: Ctx): Content {
  const ownership = i.kind === "ownership";
  return {
    whatsapp: wa("transfer_accepted", i.title, i.toName),
    subject: `${i.toName} accepted ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: ownership ? "Your transfer was accepted" : "Your display loan was accepted",
      paragraphs: [ownership ? rich`${strong(i.toName)} accepted the transfer of ${q(i.title)}. The artwork's provenance passport now shows the change.` : rich`${strong(i.toName)} accepted ${q(i.title)} for display. The artwork's provenance passport records where it is.`],
      cta: { label: "See the passport", url: `${c.site}/verify/${i.artworkId}` },
    },
  };
}

export function transferCancelled(i: { title: string; fromName: string; kind: string }): Content {
  const ownership = i.kind === "ownership";
  return {
    whatsapp: wa("transfer_not_done", i.title, `cancelled by ${i.fromName}`),
    subject: `The ${ownership ? "transfer" : "display loan"} of ${q(short(i.title))} was cancelled`,
    category: "transactional",
    layout: {
      audience: "anyone",
      heading: `The ${ownership ? "transfer" : "display loan"} was cancelled`,
      paragraphs: [rich`${strong(i.fromName)} cancelled the ${ownership ? "transfer" : "display loan"} of ${q(i.title)}, so there is nothing left for you to accept.`],
      reason: `You're getting this because ${i.fromName} had invited this email address on GalleryZone.`,
    },
  };
}

/** The invitee said no, so the person who made the offer hears it. */
export function transferDeclined(i: { artworkId: string; title: string; toName: string; kind: string; role: string }, c: Ctx): Content {
  const ownership = i.kind === "ownership";
  return {
    whatsapp: wa("transfer_not_done", i.title, `declined by ${i.toName}`),
    subject: `${i.toName} declined ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: ownership ? "Your transfer was declined" : "Your display loan was declined",
      paragraphs: [rich`${strong(i.toName)} declined the ${ownership ? "transfer" : "display loan"} of ${q(i.title)}. Nothing has changed: the artwork is still yours.`],
      cta: { label: "See the passport", url: `${c.site}/verify/${i.artworkId}` },
    },
  };
}

// ── Compliance and agreements ───────────────────────────────────────────

export function complianceDecided(i: { kind: "gst" | "kyc" | "payout"; approved: boolean; reason?: string | undefined; role: string }, c: Ctx): Content {
  const aggregator = i.role === "aggregator";
  const label = i.kind === "gst" ? "GSTIN" : i.kind === "kyc" ? "KYC" : "Payout details";
  const approvedBody =
    i.kind === "gst"
      ? aggregator
        ? "Your GSTIN is verified. You can now reserve artwork."
        : "Your GSTIN is verified. Invoices now carry it."
      : i.kind === "kyc"
        ? "Your KYC is verified."
        : "Your bank account has been approved. Settlements can now release funds to it.";
  const rejectedBody =
    i.kind === "gst"
      ? `We couldn't verify your GSTIN. Correct the details in your profile and resubmit${aggregator ? ". You can't reserve artwork until it is approved." : ". Selling and settlements carry on in the meantime."}`
      : i.kind === "kyc"
        ? "We couldn't verify your KYC documents. Re-upload from your profile and we'll review again."
        : "We couldn't approve your bank details. Correct them in your profile and resubmit — settlements won't release until they're approved.";
  return {
    whatsapp: i.approved ? wa("check_approved", label) : wa("check_rejected", label, i.reason ?? "see your profile"),
    subject: i.approved ? `${label} verified` : `${label} needs another look`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: i.approved ? `Your ${label} is verified` : `We couldn't verify your ${label}`,
      paragraphs: [i.approved ? approvedBody : rejectedBody],
      ...(i.reason ? { note: { label: "Reviewer's note", text: i.reason } } : {}),
      cta: { label: "Open my profile", url: `${c.site}${profilePath(i.role)}` },
    },
  };
}

export function mouSigned(i: { party: "artist" | "aggregator"; version: string; signatureName: string; signedAt: Date; name: string }, c: Ctx): Content {
  const which = i.party === "artist" ? "Artist" : "Aggregator";
  return {
    whatsapp: wa("agreement_signed", i.party, i.version),
    subject: `You've signed the GalleryZone ${which} MOU`,
    category: "transactional",
    layout: {
      audience: i.party,
      heading: "Your agreement is signed",
      paragraphs: [`Thank you, ${first(i.name)}. Your signature on the GalleryZone ${which} MOU is recorded against your account. You can open the signed agreement from your profile at any time.`],
      details: [
        ["Agreement", `${which} MOU`],
        ["Version", i.version],
        ["Signed by", i.signatureName],
        ["Signed on", longDate(i.signedAt)],
      ],
      cta: { label: "Open my profile", url: `${c.site}${profilePath(i.party)}` },
    },
  };
}

// ── Aggregators and their placements ────────────────────────────────────

export function holdingReservedAggregator(i: { title: string; until: Date; advancePaise: number; displayPricePaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_reserved", i.title, inr(i.advancePaise)),
    subject: `Reserved: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Your reservation is confirmed",
      paragraphs: [`${q(i.title)} is reserved for you until ${longDate(i.until)}. Record the sale in your dashboard the moment it sells. A cash sale has to be remitted in full, never netted against your commission.`],
      details: [
        ["Artwork", i.title],
        ["Reserved until", longDate(i.until)],
        ["Advance committed", inr(i.advancePaise)],
        ["Display price", inr(i.displayPricePaise)],
      ],
      cta: { label: "Open my holdings", url: `${c.site}/aggregator/collection` },
    },
  };
}

/** The artist's work is leaving their studio. */
export function holdingReservedArtist(i: { title: string; gallery: string; until: Date; tagLocked: boolean }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_reserved_artist", i.title, i.gallery),
    subject: `${q(short(i.title))} has been reserved by a gallery`,
    category: "transactional",
    layout: {
      audience: "artist",
      preheader: `${i.gallery} will display it until ${longDate(i.until)}.`,
      heading: "A gallery has reserved your artwork",
      paragraphs: [
        rich`${strong(i.gallery)} has reserved ${q(i.title)} for display until ${strong(longDate(i.until))}.`,
        "Pack the piece to the standard in your agreement and wait for pickup instructions. If it doesn't sell within the placement window it comes back to you and returns to the marketplace automatically.",
        ...(i.tagLocked ? [] : ["The gallery is waiting on the NFC tag: lock it in the GalleryZone app before the piece leaves you. A piece can't be dispatched with an unlocked tag."]),
      ],
      cta: { label: "See this piece", url: `${c.site}/dashboard/coa-nfc` },
    },
  };
}

/**
 * ARTIST — Marketplace path. Sent when their piece is purchased on the
 * GalleryZone Online Marketplace. Client-exact copy (24 Nov 2026). The
 * Path A handout PDF is attached by emails.ts at send time; tax
 * invoice travels separately with the courier.
 */
export function artistOrderConfirmedMarketplace(
  i: {
    artworkId: string;
    title: string;
    artistName: string;
    medium: string | null;
    sizeText: string | null;
    listedPricePaise: number;
    artworkUrl: string;
  },
  c: Ctx,
): Content {
  const details: Array<[string, string]> = [
    ["Artwork ID", i.artworkId],
    ["Artwork Title", i.title],
    ["Artist Name", i.artistName],
    ...(i.medium ? ([["Medium", i.medium]] as Array<[string, string]>) : []),
    ...(i.sizeText ? ([["Artwork Size", i.sizeText]] as Array<[string, string]>) : []),
    ["Listed Price", inr(i.listedPricePaise)],
    ["Sales Channel", "Galleryzone Online Marketplace"],
    ["Status", "Sold – Ready for Fulfillment"],
    ["Next Stage", "Artwork Preparation & Shipment"],
    ["Pickup", "To be scheduled by Galleryzone"],
  ];
  return {
    whatsapp: wa("sale_marketplace", i.title, inr(i.listedPricePaise)),
    subject: `Order Confirmed – ${i.title} (ID: ${i.artworkId}) | GalleryZone Online Marketplace`,
    category: "transactional",
    layout: {
      audience: "artist",
      preheader: `Your artwork has been purchased. Review the attached Path A guide before pickup.`,
      heading: "Your artwork is sold — ready for fulfillment",
      paragraphs: [
        rich`We are pleased to confirm that your artwork has been purchased and reserved for fulfillment through the ${strong("Galleryzone Online Marketplace")}.`,
        "This email serves as confirmation of the order details for the artwork mentioned below. The artwork will now proceed to the authentication, packing, pickup, and delivery process as per the Galleryzone marketplace fulfillment standards.",
        "Please note that this order confirmation does not require you to dispatch the artwork independently. Galleryzone will coordinate the shipment/pickup process and provide the relevant Tax invoice/Delivery Challan documentation through the platform.",
      ],
      details,
      note: {
        label: "Artist action required (Path A: Sell on the Marketplace Guide)",
        text:
          "The attached Path A guide walks you through what to prepare before pickup. Please review it carefully to complete:\n\n• Your bottom-right signature on the artwork\n• NFC/QR tag verification\n• Videographed 3-layer protective packaging\n• Tax invoice / Delivery Challan attachment to the parcel\n\nDo NOT hand over the artwork to any person other than the designated pickup representative identified for the shipment.\n\nFrom your Orders page you can tap \"Confirm\" to acknowledge, then \"Ready to ship\" once the parcel is packed -- that is the step that books the courier.",
      },
      // CTA goes to Orders so the artist lands exactly where the Confirm +
      // Ready-to-ship buttons live (14 Dec 2026 feedback: the old link to the
      // artwork page meant the artist had to navigate to Orders by hand).
      // The artwork link stays on each row of the Orders table for context.
      cta: { label: "Open my Orders", url: `${c.site}/dashboard/orders` },
      footnote:
        "Pickup date, courier and AWB details appear on the Orders page as soon as you tap \"Ready to ship\".",
    },
  };
}

/**
 * ARTIST — Aggregator path. Sent when their piece is reserved by an
 * aggregator (counter-sales channel). Client-exact copy (24 Nov 2026).
 * The Path B handout PDF + delivery challan are attached by emails.ts
 * at send time.
 */
export function artistConsignmentReservedAggregator(
  i: {
    artworkId: string;
    title: string;
    artistName: string;
    medium: string | null;
    sizeText: string | null;
    listedPricePaise: number;
    artworkUrl: string;
  },
  _c: Ctx,
): Content {
  const details: Array<[string, string]> = [
    ["Artwork ID", i.artworkId],
    ["Artwork Title", i.title],
    ["Artist Name", i.artistName],
    ...(i.medium ? ([["Medium", i.medium]] as Array<[string, string]>) : []),
    ...(i.sizeText ? ([["Artwork Size", i.sizeText]] as Array<[string, string]>) : []),
    ["Listed Price", inr(i.listedPricePaise)],
    ["Consignment Channel", "Galleryzone Aggregator Sales Channel"],
    ["Status", "Reserved for Consignment"],
    ["Next Stage", "Artwork Preparation & Shipment"],
    ["Pickup", "To be scheduled by Galleryzone"],
  ];
  return {
    whatsapp: wa("pickup_booked_artist", i.title),
    subject: `Artwork Reserved for Consignment – ${i.title} (ID: ${i.artworkId}) | GalleryZone Aggregator Channel`,
    category: "transactional",
    layout: {
      audience: "artist",
      preheader: `Your artwork is reserved for display. Review the attached Path B guide before pickup.`,
      heading: "Your artwork is reserved for consignment",
      paragraphs: [
        rich`We are pleased to confirm that your artwork has been selected and reserved for consignment through the ${strong("Galleryzone Aggregator Sales Channel")}.`,
        "This email serves as confirmation of the consignment details for the artwork mentioned below. The artwork will now proceed to the preparation, packing, pickup, and delivery process as per the Galleryzone consignment standards.",
        "Please note that the reservation of the artwork does not require you to dispatch it independently. Galleryzone will coordinate the shipment/pickup process and provide the relevant instructions and documentation through the platform.",
      ],
      details,
      note: {
        label: "Artist action required (Path B: Display Through Aggregators Guide)",
        text:
          "The attached Path B guide walks you through what to prepare before pickup. Please review it carefully to complete:\n\n• Framing\n• Nylon threading\n• Hardware kit\n• 5 Display cards (280–300 gsm)\n• Videographed 3-layer packaging\n• Delivery Challan preparation\n\nDo NOT hand over the artwork to any person other than the designated pickup representative identified for the shipment.",
      },
      cta: { label: "View this artwork", url: i.artworkUrl },
      footnote:
        "Pickup date, courier and AWB details will be communicated through the GalleryZone platform.",
    },
  };
}

/**
 * Consignment-received notification sent to the aggregator confirming
 * an artwork is on its way to their venue. Mirrors the artist copy but
 * framed from the receiving end — they need to log receipt, verify the
 * NFC + packing, and sign the delivery challan.
 */
export function consignmentDispatchedAggregator(
  i: {
    artworkId: string;
    title: string;
    artistName: string;
    medium: string | null;
    sizeText: string | null;
    listedPricePaise: number;
    aggregatorVenue: string;
    challanNumber: string;
    currentDeadline: Date | null;
  },
  c: Ctx,
): Content {
  const details: Array<[string, string]> = [
    ["Artwork ID", i.artworkId],
    ["Artwork Title", i.title],
    ["Artist Name", i.artistName],
    ...(i.medium ? ([["Medium", i.medium]] as Array<[string, string]>) : []),
    ...(i.sizeText ? ([["Artwork Size", i.sizeText]] as Array<[string, string]>) : []),
    ["Listed Price", inr(i.listedPricePaise)],
    ["Dispatched To", i.aggregatorVenue],
    ["Delivery Challan No.", i.challanNumber],
    ...(i.currentDeadline
      ? ([[
          "Current Placement Deadline",
          longDate(i.currentDeadline),
        ]] as Array<[string, string]>)
      : []),
  ];
  return {
    whatsapp: wa("holding_dispatched", i.title, i.artistName),
    subject: `Consignment in transit — ${q(short(i.title))} by ${i.artistName}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      preheader: `${q(i.title)} is on its way. Delivery challan attached.`,
      heading: "Artwork on its way to your venue",
      paragraphs: [
        rich`${strong(i.title)} by ${strong(i.artistName)} has been reserved for display at ${strong(i.aggregatorVenue)} and is being dispatched by GalleryZone.`,
        "On receipt, verify the NFC, inspect packing, sign the delivery challan and record its arrival in your dashboard. The delivery challan is attached — retain your copy for your records.",
      ],
      details,
      note: {
        label: "On receipt",
        text: [
          "• Inspect the parcel before opening. Photograph any external damage.",
          "• Verify the NFC tag matches the artwork ID on the challan.",
          "• Sign and retain the designated copy of the delivery challan.",
          "• Record receipt in your GalleryZone dashboard to start the placement clock.",
        ].join("\n"),
      },
      cta: { label: "Open my collection", url: `${c.site}/aggregator/collection` },
    },
  };
}

/** An aggregator priced a piece far above GalleryZone's offer. Allowed, but GalleryZone is told. */
/**
 * Admin notification on EVERY aggregator reservation. Previously nothing
 * was sent to admin when an aggregator paid — client flagged this as a
 * critical visibility gap (28 Nov 2026). Shows aggregator name, artwork,
 * what they paid, and a direct link to the admin reservation view.
 */
export function holdingReservedAdmin(
  i: {
    title: string;
    aggregatorName: string;
    artistName: string;
    advancePaise: number;
    deliveryPaise: number;
    displayPricePaise: number;
    paymentId: string;
    artworkId: string;
    holdingId: string;
  },
  c: Ctx,
): Content {
  const total = i.advancePaise + i.deliveryPaise;
  return {
    subject: `Reservation: ${q(short(i.title))} — ${inr(total)} paid`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "An aggregator just reserved a piece",
      paragraphs: [
        rich`${strong(i.aggregatorName)} reserved ${q(i.title)} by ${strong(i.artistName)}. They paid ${strong(inr(total))} through Razorpay — this is now in escrow against the holding.`,
      ],
      details: [
        ["Aggregator", i.aggregatorName],
        ["Artwork", i.title],
        ["Artist", i.artistName],
        ["Advance", inr(i.advancePaise)],
        ["Delivery deposit", inr(i.deliveryPaise)],
        ["Total escrowed", inr(total)],
        ["Display price (buyer-facing)", inr(i.displayPricePaise)],
        ["Razorpay payment id", i.paymentId],
      ],
      cta: { label: "Open this reservation", url: `${c.site}/admin/aggregators` },
      footnote:
        "The escrow is released when the piece sells (advance returns, delivery is consumed) or when the aggregator returns it (advance returns, delivery is forfeited).",
    },
  };
}

/** Money captured by Razorpay for an order that was already cancelled
 *  by the time the webhook arrived -- the buyer closed the Razorpay
 *  sheet fast and /abandon raced the webhook. Admin sees this and
 *  decides: refund via Razorpay dashboard, or reinstate the order. */
export function orphanPaymentAdmin(
  i: { orderId: string; customerId: string | null; artworkId: string | null; amountPaise: number; providerPaymentId: string | null; secondPayment?: boolean },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("team_alert", `${inr(i.amountPaise)} was captured with no order to match it`),
    subject: `Orphan payment: ${inr(i.amountPaise)} captured ${i.secondPayment ? "twice for one order" : "on a cancelled order"}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: i.secondPayment ? "Razorpay captured a second payment" : "Razorpay captured money for a cancelled order",
      paragraphs: [
        i.secondPayment
          ? rich`A second payment of ${strong(inr(i.amountPaise))} was captured for order ${strong(i.orderId)}, which was already settled by the first. The buyer has paid twice -- refund this payment from the Razorpay dashboard.`
          : rich`${strong(inr(i.amountPaise))} landed in Razorpay for order ${strong(i.orderId)}, but the order was already cancelled when the webhook arrived. Buyer's money is sitting unmatched -- refund it via the Razorpay dashboard, or reinstate the order if the piece is still available and the buyer still wants it.`,
      ],
      details: [
        ["Order", i.orderId],
        ["Amount captured", inr(i.amountPaise)],
        ...(i.providerPaymentId ? [["Razorpay payment id", i.providerPaymentId] as [string, string]] : []),
        ...(i.customerId ? [["Customer id", i.customerId] as [string, string]] : []),
        ...(i.artworkId ? [["Artwork id", i.artworkId] as [string, string]] : []),
      ],
      cta: { label: "Open orphan payments", url: `${c.site}/admin/orphan-payments` },
      footnote:
        "This gets written as an orphanPayments row so it can't be missed. If the same payment id arrives twice (webhook retry), only one row is created.",
    },
  };
}

export function newSaleAdmin(i: { orderId: string; title: string; totalPaise: number }, c: Ctx): Content {
  return {
    subject: `New sale: ${inr(i.totalPaise)} for ${q(short(i.title, 40))}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "A piece has sold",
      paragraphs: [rich`${q(i.title)} has been sold and paid for. Keep an eye on it until it is dispatched.`],
      details: [["Order", i.orderId], ["Paid", inr(i.totalPaise)]],
      cta: { label: "Open the order", url: `${c.site}/admin/orders/${i.orderId}` },
    },
  };
}

/** The buyer paid for a piece their order could no longer have (BH-02): say so, and that the money is coming back. */
export function paidConflictBuyer(i: { orderId: string; title: string; amountPaise: number; reason: string }, c: Ctx): Content {
  return {
    whatsapp: wa("order_refund", i.title, inr(i.amountPaise)),
    subject: `Refund for ${q(short(i.title))}: it is no longer available`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "We couldn't complete your order",
      paragraphs: [
        rich`Your payment for ${q(i.title)} reached us, but the order could not be completed. ${i.reason}`,
        "We are returning the full amount to the payment method you used. Banks usually take 5 to 7 working days to show it. If it has not arrived by then, write to us.",
      ],
      details: [["Order", i.orderId], ["Refund", inr(i.amountPaise)]],
      cta: { label: "Browse other pieces", url: `${c.site}/marketplace` },
    },
  };
}

export function paidConflictAdmin(
  i: { orderId: string; title: string; amountPaise: number; reason: string; refundStatus: string; providerRefundId: string | null },
  c: Ctx,
): Content {
  const failed = i.refundStatus === "failed";
  return {
    whatsapp: failed ? wa("team_alert", `a refund of ${inr(i.amountPaise)} failed for ${i.title}`) : undefined,
    subject: failed ? `Refund failed: ${inr(i.amountPaise)} on a paid conflict` : `Paid conflict: ${inr(i.amountPaise)} refunded automatically`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: failed ? "A refund needs doing by hand" : "A payment arrived too late",
      paragraphs: [
        rich`${strong(inr(i.amountPaise))} was paid for ${q(i.title)} on order ${strong(i.orderId)}, but the piece was no longer that order's to buy. ${i.reason}`,
        failed
          ? "The automatic refund failed. The buyer has paid and has nothing: refund it from the Razorpay dashboard."
          : "No sale was recorded and the money has been sent back. Nothing else to do unless the refund shows as failed in Razorpay.",
      ],
      details: [
        ["Order", i.orderId],
        ["Amount", inr(i.amountPaise)],
        ["Refund status", i.refundStatus],
        ...(i.providerRefundId ? [["Razorpay refund id", i.providerRefundId] as [string, string]] : []),
      ],
      cta: { label: "Open the order", url: `${c.site}/admin/orders/${i.orderId}` },
    },
  };
}

export function holdingPriceWarning(i: { title: string; aggregatorName: string; sellingPricePaise: number; offerPaise: number | null; artworkId: string }, c: Ctx): Content {
  // The offer is only known on the route that computes it in the request; the other route stores the flag, not the offer.
  const over = i.offerPaise ? Math.round((i.sellingPricePaise / i.offerPaise - 1) * 100) : null;
  return {
    subject: over === null ? `Price warning: ${q(short(i.title))} priced above the offer` : `Price warning: ${q(short(i.title))} priced ${over}% above the offer`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "A piece was priced far above your offer",
      paragraphs: [over === null || !i.offerPaise ? rich`${strong(i.aggregatorName)} reserved ${q(i.title)} at ${strong(inr(i.sellingPricePaise))} before GST, far above GalleryZone's offer.` : rich`${strong(i.aggregatorName)} reserved ${q(i.title)} at ${strong(inr(i.sellingPricePaise))} before GST, ${over}% above GalleryZone's price of ${inr(i.offerPaise)}.`, "This is allowed and the reservation went through. It is a heads-up in case you want to look at it."],
      cta: { label: "Open this artwork", url: `${c.site}/admin/artworks/${i.artworkId}` },
    },
  };
}

export function holdingExtensionRequested(i: { title: string; aggregatorName: string; until: Date; assurance: string; artworkId: string }, c: Ctx): Content {
  return {
    subject: `Extension to decide: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "An aggregator wants to keep a piece longer",
      paragraphs: [rich`${strong(i.aggregatorName)} is asking to keep ${q(i.title)} past ${strong(longDate(i.until))}.`, "If nobody answers before the window ends, the piece goes back and the advance is released."],
      note: { label: "Their assurance that it will sell", text: i.assurance },
      cta: { label: "Review the request", url: `${c.site}/admin/artworks/${i.artworkId}` },
    },
  };
}

export function holdingExtensionDecided(i: { title: string; approved: boolean; newUntil: Date | null; note: string | null }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_extension", i.title, i.approved ? "approved" : "not approved"),
    subject: i.approved ? `You can keep ${q(short(i.title))} longer` : `Your request for ${q(short(i.title))} was not approved`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: i.approved ? "Your request was approved" : "Your request was not approved",
      paragraphs: [i.approved ? rich`You can keep ${q(i.title)} until ${strong(i.newUntil ? longDate(i.newUntil) : "the new date")}. Your advance stays held until then.` : `${q(i.title)} goes back at the end of its window, and your advance is released then.`],
      ...(i.note ? { note: { label: "GalleryZone's note", text: i.note } } : {}),
      cta: { label: "Open my inventory", url: `${c.site}/aggregator/collection` },
    },
  };
}

/** The window ended and the piece moved on. The advance is released the same day. */
export function holdingPeriodEnded(i: { title: string; advancePaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_ended", i.title, inr(i.advancePaise)),
    subject: `Your period has ended: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Your display period has ended",
      paragraphs: [`Your period for ${q(i.title)} has ended and it is now available to another aggregator.`, "The advance has been credited back to your account. The delivery deposit is not refunded on an unsold piece."],
      details: [
        ["Artwork", i.title],
        ["Advance released", inr(i.advancePaise)],
      ],
      cta: { label: "See my earnings", url: `${c.site}/aggregator/earnings` },
    },
  };
}

/**
 * Day-20 display reminder. The placement window is 30 days; this fires
 * 10 days before expiry so the aggregator has time to plan for the
 * handoff (next-reservation transfer or return packaging). Payload is
 * title-only; the attached SOP handout covers the detailed steps.
 */
export function holdingDisplayDay20(i: { title: string }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_10_days_left", i.title),
    subject: `10 days left on display: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      preheader: `${q(i.title)} has been on display for 20 days. The attached SOP covers what to prepare for the handoff.`,
      heading: "10 days left on your placement window",
      paragraphs: [
        rich`${q(i.title)} has been on display for ${strong("20 days")}. Your 30-day placement window ends in 10 days — on the end date the piece either moves to the next aggregator or returns to the artist.`,
        "The attached SOP walks you through the next-reservation transfer and the return packaging — review it now so the handoff is ready when the window closes.",
      ],
      cta: { label: "Open this placement", url: `${c.site}/aggregator/collection` },
      footnote:
        "If you plan to request an extension, do it before the window closes — late requests can't be approved.",
    },
  };
}

/** The aggregator sent an unsold piece back before its window ran out. */
export function holdingReturnedAggregator(i: { title: string; advancePaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_returned", i.title, inr(i.advancePaise)),
    subject: `You returned ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Your return is recorded",
      paragraphs: [`${q(i.title)} is back on the marketplace and open to other aggregators. The advance has been credited back to your account; the delivery deposit is not refunded on an unsold piece.`],
      details: [
        ["Artwork", i.title],
        ["Advance returned", inr(i.advancePaise)],
      ],
      cta: { label: "See my earnings", url: `${c.site}/aggregator/earnings` },
    },
  };
}

export function holdingReturnedArtist(i: { title: string; gallery: string }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_returned_artist", i.title, i.gallery),
    subject: `${q(short(i.title))} is coming back to the marketplace`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "A gallery has returned your artwork",
      paragraphs: [rich`${strong(i.gallery)} didn't sell ${q(i.title)} and has sent it back. It is listed on the marketplace again.`],
      cta: { label: "See this piece", url: `${c.site}/dashboard/coa-nfc` },
    },
  };
}

export function saleRecordedAggregator(i: { title: string; soldPricePaise: number; buyerName: string; cash: boolean; remitBy: Date | null }, c: Ctx): Content {
  const rows: Array<[string, string]> = [
    ["Artwork", i.title],
    ["Sold for", inr(i.soldPricePaise)],
    ["Buyer", i.buyerName],
    ["Payment", i.cash ? "Cash at your premises" : "Paid to GalleryZone directly"],
  ];
  if (i.cash && i.remitBy) rows.push(["Remit by", longDate(i.remitBy)]);
  return {
    whatsapp: wa("gallery_sale_recorded", i.title, inr(i.soldPricePaise)),
    subject: `Sale recorded: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Your sale is recorded",
      paragraphs: [i.cash ? "The buyer paid you in cash, so the full amount is due to GalleryZone. Remit it from your settlements page; it is never netted against your commission." : "The buyer is paying GalleryZone directly, so there is nothing for you to remit."],
      details: rows,
      cta: i.cash ? { label: "Open my settlements", url: `${c.site}/aggregator/settlements` } : { label: "Open my sales", url: `${c.site}/aggregator/orders` },
    },
  };
}

export function saleRecordedArtist(i: { title: string; gallery: string }, c: Ctx): Content {
  return {
    whatsapp: wa("sale_at_gallery", i.title, i.gallery),
    subject: `Sold through ${i.gallery}: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork sold at a gallery",
      paragraphs: [rich`${strong(i.gallery)} has recorded a sale of ${q(i.title)}. The piece has left its display, and the sale is in your dashboard.`],
      cta: { label: "Open my orders", url: `${c.site}/dashboard/orders` },
    },
  };
}

/** "razorpay_upi" is how the gateway names it; a person reads "UPI". */
function methodLabel(method: string): string {
  const m = method.replace(/^razorpay_?/, "").replace(/_/g, " ").trim();
  const known: Record<string, string> = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI", simulated: "Test payment" };
  return known[m] ?? (m ? m.charAt(0).toUpperCase() + m.slice(1) : "Razorpay");
}

/** What an aggregator pays in is money; they get a receipt for each kind. */
export function walletTopupReceived(i: { amountPaise: number; paidAt: Date; method: string | null }, c: Ctx): Content {
  const rows: Array<[string, string]> = [
    ["Amount added", inr(i.amountPaise)],
    ["Date", longDate(i.paidAt)],
  ];
  if (i.method) rows.push(["Paid by", methodLabel(i.method)]);
  return {
    whatsapp: wa("payment_received", "payment", inr(i.amountPaise)),
    subject: `Payment received: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Payment received",
      paragraphs: [`We've received your payment of ${inr(i.amountPaise)}.`],
      details: rows,
      cta: { label: "See my earnings", url: `${c.site}/aggregator/earnings` },
    },
  };
}

export function remittanceReceived(i: { amountPaise: number; paidAt: Date; saleCount: number; method: string | null }, c: Ctx): Content {
  const rows: Array<[string, string]> = [
    ["Amount remitted", inr(i.amountPaise)],
    ["Sales covered", String(i.saleCount)],
    ["Date", longDate(i.paidAt)],
  ];
  if (i.method) rows.push(["Paid by", methodLabel(i.method)]);
  return {
    whatsapp: wa("payment_received", "cash sale payment", inr(i.amountPaise)),
    subject: `Remittance received: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "Your remittance is received",
      paragraphs: [`We've received ${inr(i.amountPaise)} for ${i.saleCount === 1 ? "your cash sale" : `your ${i.saleCount} cash sales`}. They're marked as remitted.`],
      details: rows,
      cta: { label: "Open my settlements", url: `${c.site}/aggregator/settlements` },
    },
  };
}

/** The reservation was paid but couldn't be completed (someone else got the piece first), so the money goes back. */
export function reservationRefunded(i: { title: string | null; amountPaise: number }, c: Ctx): Content {
  const piece = i.title ? q(i.title) : "the piece";
  return {
    whatsapp: wa("reservation_refund", inr(i.amountPaise)),
    subject: "Your reservation payment is being refunded",
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "We couldn't complete your reservation",
      paragraphs: [`Your payment went through, but ${piece} could not be reserved for you, so we've refunded it in full. You haven't lost anything.`, "The refund goes back to the payment method you used. Banks usually take a few working days to show it."],
      details: [["Refund", inr(i.amountPaise)]],
      cta: { label: "Browse the catalogue", url: `${c.site}/aggregator/inventory` },
    },
  };
}

/** A refund that the gateway refused is a person's job: the aggregator has paid and has nothing. */
export function refundFailedAdmin(i: { intentId: string; aggregatorName: string; amountPaise: number; reason: string }, c: Ctx): Content {
  return {
    whatsapp: wa("team_alert", `a refund of ${inr(i.amountPaise)} to ${i.aggregatorName} failed`),
    subject: `Refund failed: ${inr(i.amountPaise)} for ${i.aggregatorName}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "A refund needs doing by hand",
      paragraphs: [rich`${strong(i.aggregatorName)} paid ${strong(inr(i.amountPaise))} for a reservation that could not be completed, and the automatic refund failed. They have paid and have nothing, so please refund it from the Razorpay dashboard.`],
      details: [["Reservation payment", i.intentId]],
      note: { label: "What the gateway said", text: i.reason },
      cta: { label: "Open settlements", url: `${c.site}/admin/settlements` },
    },
  };
}

const ISSUE_LABEL: Record<string, string> = {
  damaged_in_transit: "Damaged in transit",
  wrong_piece: "Wrong piece",
  quality_issue: "Quality issue",
  coa_nfc_problem: "Certificate or NFC problem",
  missing_accessories: "Missing accessories",
  other: "Other",
};

export function holdingReportFiledAdmin(i: { title: string; aggregatorName: string; artistName: string; issueType: string; description: string }, c: Ctx): Content {
  const issue = ISSUE_LABEL[i.issueType] ?? i.issueType;
  return {
    subject: `Holding report: ${q(short(i.title))} (${issue})`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "An aggregator reported a problem",
      paragraphs: [rich`${strong(i.aggregatorName)} reported a problem with ${q(i.title)} by ${i.artistName}.`],
      details: [["Issue", issue]],
      note: { label: "What they wrote", text: i.description },
      cta: { label: "Open holding reports", url: `${c.site}/admin/moderation/holding-reports` },
    },
  };
}

export function holdingReportResolved(i: { title: string; resolutionNote: string | null }, c: Ctx): Content {
  return {
    whatsapp: wa("report_resolved", i.title),
    subject: `Your report on ${q(short(i.title))} is resolved`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "We've resolved your report",
      paragraphs: [`GalleryZone has looked into the problem you reported on ${q(i.title)} and marked it resolved.`],
      ...(i.resolutionNote ? { note: { label: "What we did", text: i.resolutionNote } } : {}),
      cta: { label: "Open my inventory", url: `${c.site}/aggregator/collection` },
    },
  };
}

// ── Withdrawals ─────────────────────────────────────────────────────────

export function withdrawalRequested(i: { amountPaise: number; role: string }, c: Ctx): Content {
  return {
    whatsapp: wa("withdrawal_requested", inr(i.amountPaise)),
    subject: `Withdrawal request received: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "We've received your withdrawal request",
      paragraphs: ["Payouts are processed within 2 working days and land in the bank account on your profile."],
      details: [
        ["Amount", inr(i.amountPaise)],
        ["Goes to", "The bank account on your profile"],
      ],
      cta: { label: "View my earnings", url: `${c.site}${earningsPath(i.role)}` },
    },
  };
}

export function withdrawalRequestedAdmin(i: { name: string; amountPaise: number }, c: Ctx): Content {
  return {
    subject: `Withdrawal to approve: ${inr(i.amountPaise)} for ${i.name}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "Withdrawal awaiting approval",
      paragraphs: [rich`${strong(i.name)} requested ${strong(inr(i.amountPaise))}.`],
      cta: { label: "Open withdrawals", url: `${c.site}/admin/moderation/withdrawals` },
    },
  };
}

export function withdrawalDecided(i: { amountPaise: number; approved: boolean; role: string }, c: Ctx): Content {
  return {
    whatsapp: wa(i.approved ? "payout_sent" : "payout_not_sent", inr(i.amountPaise)),
    subject: i.approved ? `Payout sent: ${inr(i.amountPaise)}` : `Withdrawal not approved: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: i.approved ? "Your payout has been sent" : "Your withdrawal wasn't approved",
      paragraphs: [i.approved ? "The money has been transferred to the bank account on your profile. Allow 1 to 2 working days for it to appear." : "The amount is back in your earnings. Reply to this email if you'd like to know why."],
      details: [["Amount", inr(i.amountPaise)]],
      cta: { label: "View my earnings", url: `${c.site}${earningsPath(i.role)}` },
    },
  };
}

// ── Support ─────────────────────────────────────────────────────────────

export function supportAck(i: { subject: string; role: string }, c: Ctx): Content {
  const path: Record<string, string> = { artist: "/dashboard/support", aggregator: "/aggregator/support" };
  return {
    whatsapp: wa("support_received", i.subject),
    subject: `We've got your message: ${i.subject}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Thanks, we've got it",
      paragraphs: [rich`We've received your message about ${strong(i.subject)} and someone will come back to you, usually within one working day.`, "You can reply to this email to add anything else."],
      cta: { label: "View my messages", url: `${c.site}${path[i.role] ?? "/account/support"}` },
      reason: "You're getting this because you contacted GalleryZone support.",
    },
  };
}

export function supportNewAdmin(i: { subject: string; message: string; name: string; email: string | null; role: string | null }): Content {
  return {
    subject: `Support: ${i.subject}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "New support ticket",
      paragraphs: [rich`${strong(i.name)}${i.email ? ` (${i.email}${i.role ? `, ${i.role}` : ""})` : ""} wrote:`],
      note: { label: i.subject, text: i.message },
      footnote: "Reply to this email to answer them directly.",
    },
    ...(i.email ? { replyTo: i.email } : {}),
  };
}

// ── Stages that used to pass in silence (25 Dec 2026) ───────────────────

const homePath = (role: string): string => (role === "artist" ? "/dashboard" : role === "aggregator" ? "/aggregator/dashboard" : role === "admin" ? "/admin" : "/account");

/** Their number is confirmed. On WhatsApp this is the welcome: it is the first moment there is a number to write to. */
export function phoneConfirmed(i: { name: string; role: string; whatsapp: boolean }, c: Ctx): Content {
  return {
    whatsapp: i.whatsapp ? wa(i.role === "artist" ? "welcome_artist" : i.role === "aggregator" ? "welcome_aggregator" : "welcome_collector", first(i.name)) : undefined,
    subject: "Your phone number is confirmed",
    category: "security",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your number is confirmed",
      paragraphs: [
        i.whatsapp ? "Your phone number is now confirmed on GalleryZone, and we'll send your account and order updates to it on WhatsApp. You can switch that off in your settings, or by replying STOP." : "Your phone number is now confirmed on GalleryZone.",
        "If you didn't do this, reply to this email straight away.",
      ],
      cta: { label: "Open my account", url: `${c.site}${homePath(i.role)}` },
    },
  };
}

export function passwordChanged(i: { name: string; role: string; at: Date }): Content {
  const when = i.at.toLocaleString("en-IN", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return {
    whatsapp: wa("password_changed", when),
    subject: "Your GalleryZone password was changed",
    category: "security",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your password was changed",
      paragraphs: [`Hi ${first(i.name)}, the password on your GalleryZone account was changed on ${when}.`, rich`${strong("If this wasn't you")}, reset your password now from the sign-in page and reply to this email so we can help.`],
    },
  };
}

/** The account is created but a step is missing. Two of these at most: day 2 and day 7. */
export function setupReminder(i: { name: string; role: string; step: string; path: string }, c: Ctx): Content {
  return {
    whatsapp: wa("setup_reminder", first(i.name), i.step),
    subject: `Next step: ${i.step}`,
    category: "reminder",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your account is almost ready",
      paragraphs: [rich`Hi ${first(i.name)}, your GalleryZone account is set up except for one thing. Next, ${strong(i.step)}.`, "It only takes a few minutes, and you can reply to this email if you get stuck."],
      cta: { label: "Continue setup", url: `${c.site}${i.path}` },
    },
  };
}

const CHECK_LABEL = { gst: "GSTIN", kyc: "KYC", payout: "payout details" } as const;
export type CheckKind = keyof typeof CHECK_LABEL;

export function checkSubmitted(i: { kind: CheckKind; role: string }, c: Ctx): Content {
  return {
    whatsapp: wa("check_submitted", CHECK_LABEL[i.kind]),
    subject: `We're checking your ${CHECK_LABEL[i.kind]}`,
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Received, and in review",
      paragraphs: [`We've received your ${CHECK_LABEL[i.kind]}. Our team checks each one by hand, and we'll tell you as soon as it's decided. There is nothing more for you to do.`],
      cta: { label: "Open my profile", url: `${c.site}${profilePath(i.role)}` },
    },
  };
}

export function checkSubmittedAdmin(i: { kind: CheckKind; name: string; role: string }, c: Ctx): Content {
  const queue = { gst: "gst", kyc: "kyc", payout: "payouts" }[i.kind];
  return {
    subject: `To check: ${CHECK_LABEL[i.kind]} from ${i.name}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: `New ${CHECK_LABEL[i.kind]} to check`,
      paragraphs: [rich`${strong(i.name)} (${i.role}) has submitted their ${CHECK_LABEL[i.kind]} for review.`],
      cta: { label: "Open the queue", url: `${c.site}/admin/moderation/${queue}` },
    },
  };
}

export function deletionRequested(i: { role: string }): Content {
  return {
    whatsapp: wa("account_request_received", "delete"),
    subject: "We've received your account deletion request",
    category: "security",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your deletion request is with us",
      paragraphs: ["We'll review it and write to you once it's done. Until then you can cancel it from your settings.", "If you didn't ask for this, cancel it now and reply to this email."],
    },
  };
}

export function deletionRequestedAdmin(i: { name: string; reason: string }, c: Ctx): Content {
  return {
    subject: `Account deletion requested by ${i.name}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "Account deletion request",
      paragraphs: [rich`${strong(i.name)} has asked for their account to be deleted.`],
      note: { label: "Reason given", text: i.reason },
      cta: { label: "Review the request", url: `${c.site}/admin/account-deletions` },
    },
  };
}

export function deletionDeclined(i: { role: string; note: string | null }): Content {
  return {
    whatsapp: wa("account_request_declined", "delete"),
    subject: "We couldn't delete your account yet",
    category: "transactional",
    layout: {
      audience: audienceOf(i.role),
      heading: "Your deletion request is on hold",
      paragraphs: ["We can't delete the account yet. Usually that means something is still open, such as an order on its way or money still to be paid out. You can ask again once it's settled."],
      ...(i.note ? { note: { label: "Note from the reviewer", text: i.note } } : {}),
    },
  };
}

export function outForDelivery(i: { orderId: string; title: string }, c: Ctx): Content {
  return {
    whatsapp: wa("order_out_for_delivery", i.title),
    subject: `${q(short(i.title))} is out for delivery`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "Arriving today",
      paragraphs: [rich`${q(i.title)} is with the delivery person. Please keep your phone nearby in case they call.`, "Record a video while you open the parcel. If anything is damaged, it is the proof we need to help you."],
      details: [["Artwork", i.title]],
      cta: { label: "View my order", url: `${c.site}/account/orders/${i.orderId}` },
    },
  };
}

const COURIER_PROBLEM: Record<string, string> = {
  ndr: "delivery attempt failed",
  rto: "being returned to the sender",
  rto_delivered: "returned to the sender",
  lost: "lost",
  damaged: "damaged",
  pickup_failed: "pickup failed",
};

/** The courier has a problem only a person can sort out. */
export function deliveryProblemAdmin(i: { reference: string; title: string; problem: string; courierStatus: string }, c: Ctx): Content {
  const problem = COURIER_PROBLEM[i.problem] ?? i.problem;
  return {
    whatsapp: wa("team_alert", `the courier reports a problem with ${i.title} (${problem})`),
    subject: `Delivery problem: ${q(short(i.title))} (${problem})`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "A delivery needs attention",
      paragraphs: [rich`The courier has reported a problem with ${strong(i.title)}.`],
      details: [["Shipment", i.reference], ["Problem", problem], ["Courier's words", i.courierStatus]],
      cta: { label: "Open orders", url: `${c.site}/admin/orders` },
    },
  };
}

export function holdingArrived(i: { title: string; until: Date }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_arrived", i.title, longDate(i.until)),
    subject: `${q(short(i.title))} has reached your venue`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "The artwork has arrived",
      paragraphs: [rich`${q(i.title)} was delivered to your venue, so your display period starts today and runs until ${strong(longDate(i.until))}.`, "Please check the piece now and report any damage today, with photos."],
      details: [["Artwork", i.title], ["Display until", longDate(i.until)]],
      cta: { label: "Open my collection", url: `${c.site}/aggregator/collection` },
    },
  };
}

/** GalleryZone called a piece back. To the gallery. */
export function holdingRecalled(i: { title: string; advancePaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("holding_recalled", i.title),
    subject: `GalleryZone has called back ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "aggregator",
      heading: "This piece has been called back",
      paragraphs: [rich`GalleryZone has ended your display of ${q(i.title)}. Please take it off display and keep it packed and safe until it is collected. If you'd like to know why, reply to this email.`],
      details: [["Artwork", i.title], ["Advance released", inr(i.advancePaise)]],
      cta: { label: "Open my collection", url: `${c.site}/aggregator/collection` },
    },
  };
}

export function soldElsewhereArtist(i: { title: string; amountPaise: number }, c: Ctx): Content {
  return {
    whatsapp: wa("sold_elsewhere_received", i.title, inr(i.amountPaise)),
    subject: `Marked as sold elsewhere: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: "Your artwork has left the marketplace",
      paragraphs: [rich`You marked ${q(i.title)} as sold outside GalleryZone, so it is no longer listed. Your agreement has a fee for this, and our team will review it before it is confirmed.`],
      details: [["Artwork", i.title], ["Fee under review", inr(i.amountPaise)]],
      cta: { label: "View my earnings", url: `${c.site}/dashboard/earnings` },
      footnote: "If you did this by mistake, reply to this email.",
    },
  };
}

export function soldElsewhereAdmin(i: { title: string; artistName: string; amountPaise: number }, c: Ctx): Content {
  return {
    subject: `Sold elsewhere: ${q(short(i.title))} by ${i.artistName}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "An outside sale to review",
      paragraphs: [rich`${strong(i.artistName)} marked ${q(i.title)} as sold outside GalleryZone.`],
      details: [["Fee to decide", inr(i.amountPaise)]],
      cta: { label: "Decide the fee", url: `${c.site}/admin/moderation/external-fees` },
    },
  };
}

export function loanEnded(i: { artworkId: string; title: string; ownerName: string; forOwner: boolean; borrowerName: string }, c: Ctx): Content {
  return {
    whatsapp: wa("loan_ended", i.title, i.forOwner ? "you" : i.ownerName),
    subject: `The display loan of ${q(short(i.title))} has ended`,
    category: "transactional",
    layout: {
      audience: "anyone",
      heading: "The display loan has ended",
      paragraphs: [i.forOwner ? rich`You ended the display loan of ${q(i.title)} to ${strong(i.borrowerName)}. Please arrange the return with them.` : rich`${strong(i.ownerName)} has ended the display loan of ${q(i.title)}. Please arrange the return with them.`],
      cta: { label: "See the passport", url: `${c.site}/verify/${i.artworkId}` },
    },
  };
}

/** Money sent to an artist by hand, outside the withdrawal flow. */
export function settlementPaid(i: { amountPaise: number; royalty: boolean; reference: string | null }, c: Ctx): Content {
  return {
    whatsapp: wa("payout_sent", inr(i.amountPaise)),
    subject: `${i.royalty ? "Royalty" : "Settlement"} paid: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "artist",
      heading: i.royalty ? "Your resale royalty has been paid" : "Your settlement has been paid",
      paragraphs: [i.royalty ? "One of your artworks changed hands, and your royalty from it has been sent to the bank account on your profile." : "The money from your sale has been sent to the bank account on your profile.", "Allow 1 to 2 working days for it to appear."],
      details: [["Amount", inr(i.amountPaise)], ...(i.reference ? ([["Bank reference", i.reference]] as Array<[string, string]>) : [])],
      cta: { label: "View my earnings", url: `${c.site}/dashboard/earnings` },
    },
  };
}

export function remittanceReminder(i: { title: string; amountPaise: number; dueAt: Date; overdue: boolean }, c: Ctx): Content {
  const due = longDate(i.dueAt);
  return {
    whatsapp: wa(i.overdue ? "remittance_overdue" : "remittance_due", i.title, inr(i.amountPaise), due),
    subject: i.overdue ? `Overdue: ${inr(i.amountPaise)} from your sale of ${q(short(i.title, 40))}` : `Due soon: ${inr(i.amountPaise)} from your sale of ${q(short(i.title, 40))}`,
    category: "reminder",
    layout: {
      audience: "aggregator",
      heading: i.overdue ? "A cash sale payment is overdue" : "A cash sale payment is due soon",
      paragraphs: [i.overdue ? rich`The cash you collected for ${q(i.title)} was due to GalleryZone on ${strong(due)} and has not reached us. Please pay it now.` : rich`The cash you collected for ${q(i.title)} is due to GalleryZone by ${strong(due)}.`, "If you have already paid, you can ignore this."],
      details: [["Artwork", i.title], ["Amount", inr(i.amountPaise)], ["Due", due]],
      cta: { label: "Pay now", url: `${c.site}/aggregator/settlements` },
    },
  };
}

/** The public "Get in touch" form. The sender may have no account, so this is only an email. */
export function enquiryReceived(i: { name: string }, c: Ctx): Content {
  return {
    subject: "Thanks for writing to GalleryZone",
    category: "transactional",
    layout: {
      audience: "anyone",
      heading: "Thanks, we've got your message",
      paragraphs: [`Hi ${first(i.name)}, your message has reached our team and someone will write back to you.`, "You can reply to this email to add anything else."],
      cta: { label: "Open GalleryZone", url: `${c.site}/marketplace` },
      reason: "You're getting this because this address was entered on the GalleryZone contact form. If that wasn't you, ignore this email.",
    },
  };
}

export function enquiryAdmin(i: { type: string; name: string; email: string; senderRole: string; message: string }, c: Ctx): Content {
  return {
    subject: `New enquiry (${i.type}) from ${short(i.name, 50)}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "New message from the website",
      paragraphs: [rich`${strong(i.name)} (${i.email}, ${i.senderRole}) wrote:`],
      note: { label: i.type, text: i.message },
      cta: { label: "Open enquiries", url: `${c.site}/admin/enquiries` },
      footnote: "Reply to this email to answer them directly.",
    },
    replyTo: i.email,
  };
}

/** Only to people who switched the weekly round-up on. */
export function weeklyDigest(i: { name: string; role: string; total: number; pieces: Array<{ title: string; artist: string }> }, c: Ctx): Content {
  const settings = i.role === "artist" ? "/dashboard/settings" : i.role === "aggregator" ? "/aggregator/settings" : "/account/settings";
  return {
    subject: `${i.total} new artwork${i.total === 1 ? "" : "s"} on GalleryZone this week`,
    category: "reminder",
    layout: {
      audience: audienceOf(i.role),
      heading: "New this week",
      paragraphs: [`Hi ${first(i.name)}, ${i.total === 1 ? "one new artwork" : `${i.total} new artworks`} joined the GalleryZone marketplace this week.`],
      details: i.pieces.map((p) => [p.title, p.artist]),
      cta: { label: "See what's new", url: `${c.site}/marketplace` },
      reason: `You're getting this because you switched on the weekly digest. Switch it off here: ${c.site}${settings}`,
    },
  };
}

// ── The catalogue ───────────────────────────────────────────────────────
//
// One row per email a person can receive: who gets it, what sets it off, and
// how to render it with sample data. The preview script and the check walk this
// list, and it is where to look to answer "does GalleryZone email X?".

export type Who = "Everyone" | "Collector" | "Artist" | "Aggregator" | "Admin";

export interface CatalogueEntry {
  id: string;
  who: Who;
  when: string;
  make: (c: Ctx) => Content | null;
}

const D = new Date("2026-12-04T09:30:00Z");
const T = "Evening Raga, Udaipur";

export const catalogue: CatalogueEntry[] = [
  { id: "welcome", who: "Everyone", when: "Someone registers", make: (c) => welcome({ name: "Priya Sharma", role: "customer", verifyUrl: `${c.site}/verify-email?token=abc123` }, c) },
  { id: "verify-email", who: "Everyone", when: "They ask for the confirmation link again", make: (c) => verifyEmail({ role: "artist", verifyUrl: `${c.site}/verify-email?token=abc123` }) },
  { id: "password-reset", who: "Everyone", when: "They ask to reset their password", make: (c) => passwordReset({ name: "Priya Sharma", resetUrl: `${c.site}/reset-password?token=abc123` }) },
  { id: "signup-email-otp", who: "Everyone", when: "They sign up with email+password", make: () => signupEmailOtp({ code: "428103", name: "Priya Sharma" }) },
  { id: "password-reset-otp", who: "Everyone", when: "They ask to reset their password (OTP flow)", make: () => passwordResetOtp({ code: "428103", name: "Priya Sharma" }) },
  { id: "account-suspended", who: "Everyone", when: "An admin suspends the account", make: () => accountStatus({ status: "suspended", role: "artist" }) },
  { id: "account-restored", who: "Everyone", when: "An admin restores the account", make: () => accountStatus({ status: "active", role: "artist" }) },
  { id: "bank-account-changed", who: "Everyone", when: "The payout bank account is changed or removed", make: (c) => bankAccountChanged({ maskedAccount: "•••• 4821", role: "artist" }, c) },
  { id: "deactivation-requested", who: "Everyone", when: "They ask to deactivate their account", make: () => deactivationRequested({ role: "artist" }) },
  { id: "deactivation-decided", who: "Everyone", when: "An admin decides the request", make: () => deactivationDecided({ approved: false, note: "A settlement of ₹4,200 is still open.", role: "artist" }) },
  { id: "account-deletion-confirmed", who: "Everyone", when: "An admin completes a deletion request (PII scrubbed, transaction records retained 8yr per section 194-O)", make: () => accountDeletionConfirmed({ name: "Khushi Sharma", email: "khushi@example.in", phone: "9876543210", role: "customer" }) },
  { id: "support-ack", who: "Everyone", when: "They send a support message", make: (c) => supportAck({ subject: "My payout is late", role: "artist" }, c) },

  { id: "order-paid-buyer", who: "Collector", when: "Their payment is captured", make: (c) => orderPaidBuyer({ orderId: "ord_8f3k2", title: T, totalPaise: 1_850_000 }, c) },
  { id: "order-confirmed-buyer", who: "Collector", when: "An admin confirms the order", make: (c) => orderStatusBuyer({ orderId: "ord_8f3k2", title: T, status: "confirmed" }, c) },
  { id: "order-packed-buyer", who: "Collector", when: "The artist has packed it", make: (c) => orderStatusBuyer({ orderId: "ord_8f3k2", title: T, status: "packed" }, c) },
  { id: "order-transit-buyer", who: "Collector", when: "The courier has it", make: (c) => orderStatusBuyer({ orderId: "ord_8f3k2", title: T, status: "transit", carrier: "Delhivery", estimatedDays: 4 }, c) },
  { id: "order-delivered-buyer", who: "Collector", when: "It is marked delivered", make: (c) => orderStatusBuyer({ orderId: "ord_8f3k2", title: T, status: "delivered" }, c) },
  { id: "order-cancelled-buyer", who: "Collector", when: "The order is cancelled", make: (c) => orderStatusBuyer({ orderId: "ord_8f3k2", title: T, status: "cancelled" }, c) },
  { id: "payment-failed", who: "Collector", when: "The gateway declines their payment", make: (c) => paymentFailed({ orderId: "ord_8f3k2", title: T, totalPaise: 1_850_000 }, c) },
  { id: "transfer-invite", who: "Collector", when: "Someone invites them to take or borrow a piece", make: (c) => transferInvite({ transferId: "tr_91", toName: "Priya Sharma", fromName: "Arjun Mehta", title: T, kind: "ownership", givingPricePaise: 85_000_00 }, c) },
  { id: "transfer-fee-due", who: "Collector", when: "The recipient confirmed; the sender owes the 5% transfer fee", make: (c) => transferFeeDue({ transferId: "tr_91", title: T, toName: "Priya Sharma", givingPricePaise: 85_000_00, feeTotalPaise: 5_017_00, role: "customer" }, c) },
  { id: "transfer-accepted", who: "Collector", when: "The person they invited accepts", make: (c) => transferAccepted({ artworkId: "art_44", title: T, toName: "Priya Sharma", kind: "ownership", role: "customer" }, c) },
  { id: "transfer-cancelled", who: "Collector", when: "The sender cancels an invite", make: () => transferCancelled({ title: T, fromName: "Arjun Mehta", kind: "ownership" }) },
  { id: "transfer-declined", who: "Collector", when: "The person they invited says no", make: (c) => transferDeclined({ artworkId: "art_44", title: T, toName: "Priya Sharma", kind: "ownership", role: "customer" }, c) },
  { id: "coa-dispatched", who: "Collector", when: "The artist posts the printed certificate", make: (c) => physicalCoaDispatched({ title: T, courierRef: "DL1042233", role: "customer" }, c) },
  { id: "abandoned-cart", who: "Collector", when: "A cart sits unpaid for a day, unless they switched cart reminders off", make: (c) => abandonedCart({ title: T, extraCount: 1 }, c) },

  { id: "artwork-submitted", who: "Artist", when: "They submit an artwork", make: (c) => artworkSubmitted({ title: T }, c) },
  { id: "artwork-approved", who: "Artist", when: "An admin approves it", make: (c) => artworkApproved({ title: T, artworkId: "art_44", certificateNumber: "GZ-2026-000417" }, c) },
  { id: "artwork-rejected", who: "Artist", when: "An admin returns it", make: (c) => artworkRejected({ title: T, artworkId: "art_44", reason: "The photograph is too dark to judge the colours. Please re-shoot in daylight." }, c) },
  { id: "artwork-delisted", who: "Artist", when: "An admin removes a live piece", make: (c) => artworkDelisted({ title: T, reason: "Reported as a duplicate listing." }, c) },
  { id: "order-paid-artist", who: "Artist", when: "Their piece sells on the marketplace", make: (c) => artistOrderConfirmedMarketplace({ artworkId: "art_44", title: T, artistName: "Meera Iyer", medium: "Mixed media on canvas", sizeText: "90 x 60 cm", listedPricePaise: 2_100_000, artworkUrl: `${c.site}/dashboard/artworks/art_44` }, c) },
  { id: "order-confirmed-artist", who: "Artist", when: "The order is confirmed", make: (c) => orderStatusArtist({ orderId: "ord_8f3k2", title: T, status: "confirmed" }, c) },
  { id: "order-transit-artist", who: "Artist", when: "The courier has the piece", make: (c) => orderStatusArtist({ orderId: "ord_8f3k2", title: T, status: "transit" }, c) },
  { id: "order-delivered-artist", who: "Artist", when: "The piece is delivered", make: (c) => orderStatusArtist({ orderId: "ord_8f3k2", title: T, status: "delivered" }, c) },
  { id: "order-cancelled-artist", who: "Artist", when: "The order is cancelled", make: (c) => orderStatusArtist({ orderId: "ord_8f3k2", title: T, status: "cancelled" }, c) },
  { id: "nfc-reminder-48h", who: "Artist", when: "A linked tag is still unlocked after 48 hours", make: (c) => nfcLockReminder({ title: T, stage: "48h", linked: true }, c) },
  { id: "nfc-reminder-5d", who: "Artist", when: "…and after 5 days", make: (c) => nfcLockReminder({ title: T, stage: "5d", linked: true }, c) },
  { id: "nfc-reminder-7d", who: "Artist", when: "…and after 7 days", make: (c) => nfcLockReminder({ title: T, stage: "7d", linked: true }, c) },
  { id: "nfc-nudge", who: "Artist", when: "An admin chases the tag by hand", make: (c) => nfcLockReminder({ title: T, stage: "nudge", linked: false }, c) },
  { id: "coa-requested", who: "Artist", when: "A collector asks for the printed certificate", make: (c) => physicalCoaRequested({ title: T, requestedByName: "Priya Sharma" }, c) },
  { id: "kyc-verified", who: "Artist", when: "An admin approves their KYC", make: (c) => complianceDecided({ kind: "kyc", approved: true, role: "artist" }, c) },
  { id: "gst-needs-another-look", who: "Artist", when: "An admin rejects their GSTIN", make: (c) => complianceDecided({ kind: "gst", approved: false, reason: "The GSTIN belongs to a different legal name.", role: "artist" }, c) },
  { id: "mou-signed-artist", who: "Artist", when: "They sign the artist agreement", make: (c) => mouSigned({ party: "artist", version: "2026-10-22", signatureName: "Meera Iyer", signedAt: D, name: "Meera Iyer" }, c) },
  { id: "blog-published", who: "Artist", when: "An admin publishes their blog post", make: (c) => blogDecided({ title: "Notes from a Phad scroll", approved: true, note: null, slug: "notes-from-a-phad-scroll" }, c) },
  { id: "blog-returned", who: "Artist", when: "An admin returns their blog post", make: (c) => blogDecided({ title: "Notes from a Phad scroll", approved: false, note: "Please add a photo credit for the second image.", slug: "x" }, c) },
  { id: "holding-reserved-artist", who: "Artist", when: "A gallery reserves their piece", make: (c) => holdingReservedArtist({ title: T, gallery: "Kala Ghar Gallery", until: D, tagLocked: false }, c) },
  { id: "holding-returned-artist", who: "Artist", when: "A gallery sends the piece back", make: (c) => holdingReturnedArtist({ title: T, gallery: "Kala Ghar Gallery" }, c) },
  { id: "sale-recorded-artist", who: "Artist", when: "A gallery sells their piece", make: (c) => saleRecordedArtist({ title: T, gallery: "Kala Ghar Gallery" }, c) },
  { id: "consignment-dispatched-artist-aggregator", who: "Artist", when: "GalleryZone books the pickup for an aggregator-channel placement", make: (c) => artistConsignmentReservedAggregator({ artworkId: "art_44", title: T, artistName: "Meera Iyer", medium: "Mixed media on canvas", sizeText: "90 x 60 cm", listedPricePaise: 2_100_000, artworkUrl: `${c.site}/dashboard/artworks/art_44` }, c) },
  { id: "external-fee-decided", who: "Artist", when: "An admin decides an external-sale fee", make: (c) => externalSaleFeeDecided({ title: T, amountPaise: 240_000, waived: false }, c) },
  { id: "withdrawal-requested", who: "Artist", when: "They request a withdrawal (aggregators too)", make: (c) => withdrawalRequested({ amountPaise: 1_480_000, role: "artist" }, c) },
  { id: "withdrawal-paid", who: "Artist", when: "An admin pays it out", make: (c) => withdrawalDecided({ amountPaise: 1_480_000, approved: true, role: "artist" }, c) },
  { id: "withdrawal-declined", who: "Artist", when: "An admin declines it", make: (c) => withdrawalDecided({ amountPaise: 1_480_000, approved: false, role: "artist" }, c) },

  { id: "holding-reserved-aggregator", who: "Aggregator", when: "Their reservation completes", make: (c) => holdingReservedAggregator({ title: T, until: D, advancePaise: 370_000, displayPricePaise: 2_100_000 }, c) },
  { id: "holding-extension-decided", who: "Aggregator", when: "An admin answers an extension request", make: (c) => holdingExtensionDecided({ title: T, approved: true, newUntil: D, note: null }, c) },
  { id: "holding-display-day-20", who: "Aggregator", when: "A piece has been on display for 20 days (10 days left in window)", make: (c) => holdingDisplayDay20({ title: T }, c) },
  { id: "holding-period-ended", who: "Aggregator", when: "A placement window runs out", make: (c) => holdingPeriodEnded({ title: T, advancePaise: 370_000 }, c) },
  { id: "holding-returned-aggregator", who: "Aggregator", when: "They return an unsold piece", make: (c) => holdingReturnedAggregator({ title: T, advancePaise: 370_000 }, c) },
  { id: "sale-recorded-aggregator", who: "Aggregator", when: "They record a sale", make: (c) => saleRecordedAggregator({ title: T, soldPricePaise: 2_100_000, buyerName: "Rohan Kapoor", cash: true, remitBy: D }, c) },
  { id: "consignment-dispatched-aggregator", who: "Aggregator", when: "GalleryZone dispatches a piece to their venue", make: (c) => consignmentDispatchedAggregator({ artworkId: "art_44", title: T, artistName: "Meera Iyer", medium: "Mixed media on canvas", sizeText: "90 x 60 cm", listedPricePaise: 2_100_000, aggregatorVenue: "Kala Ghar Gallery, Jaipur", challanNumber: "GZ/DC/26-27/000042", currentDeadline: D }, c) },
  { id: "wallet-topup", who: "Aggregator", when: "A payment is received", make: (c) => walletTopupReceived({ amountPaise: 5_000_000, paidAt: D, method: "razorpay_upi" }, c) },
  { id: "remittance-received", who: "Aggregator", when: "A cash remittance is paid", make: (c) => remittanceReceived({ amountPaise: 2_100_000, paidAt: D, saleCount: 1, method: "razorpay_netbanking" }, c) },
  { id: "reservation-refunded", who: "Aggregator", when: "A paid reservation can't be completed and is refunded", make: (c) => reservationRefunded({ title: T, amountPaise: 370_000 }, c) },
  { id: "holding-report-resolved", who: "Aggregator", when: "An admin resolves their problem report", make: (c) => holdingReportResolved({ title: T, resolutionNote: "We've asked the artist to send a replacement frame." }, c) },
  { id: "mou-signed-aggregator", who: "Aggregator", when: "They sign the aggregator agreement", make: (c) => mouSigned({ party: "aggregator", version: "2026-10-22", signatureName: "Kabir Anand", signedAt: D, name: "Kabir Anand" }, c) },
  { id: "gst-verified", who: "Aggregator", when: "An admin approves their GSTIN", make: (c) => complianceDecided({ kind: "gst", approved: true, role: "aggregator" }, c) },

  { id: "artwork-submitted-admin", who: "Admin", when: "An artist submits a piece", make: (c) => artworkSubmittedAdmin({ title: T, artistName: "Meera Iyer" }, c) },
  { id: "withdrawal-requested-admin", who: "Admin", when: "Someone requests a withdrawal", make: (c) => withdrawalRequestedAdmin({ name: "Meera Iyer", amountPaise: 1_480_000 }, c) },
  { id: "deactivation-requested-admin", who: "Admin", when: "Someone asks to deactivate", make: (c) => deactivationRequestedAdmin({ name: "Meera Iyer", reason: "I'm moving abroad and stopping sales." }, c) },
  { id: "support-new-admin", who: "Admin", when: "A support ticket arrives", make: () => supportNewAdmin({ subject: "My payout is late", message: "Hi, my withdrawal from Monday hasn't arrived.\nCan you check?", name: "Meera Iyer", email: "meera@example.in", role: "artist" }) },
  { id: "holding-reserved-admin", who: "Admin", when: "An aggregator reserves a piece (every reservation)", make: (c) => holdingReservedAdmin({ title: T, aggregatorName: "Kala Ghar Gallery", artistName: "Meera Iyer", advancePaise: 390_000, deliveryPaise: 25_000, displayPricePaise: 8_190_000, paymentId: "pay_PHfZabc1234567", artworkId: "art_44", holdingId: "hld_FXnmm6" }, c) },
  { id: "holding-price-warning", who: "Admin", when: "A piece is reserved far above the offer", make: (c) => holdingPriceWarning({ title: T, aggregatorName: "Kala Ghar Gallery", sellingPricePaise: 3_000_000, offerPaise: 2_100_000, artworkId: "art_44" }, c) },
  { id: "orphan-payment-admin", who: "Admin", when: "Razorpay captures money for an already-cancelled order (buyer closed the sheet fast; /abandon raced the webhook)", make: (c) => orphanPaymentAdmin({ orderId: "ord_abc123", customerId: "cus_123", artworkId: "art_devine_ocean", amountPaise: 29_222, providerPaymentId: "pay_PhAbCd12345678" }, c) },
  { id: "new-sale-admin", who: "Admin", when: "An artwork sells on the marketplace", make: (c) => newSaleAdmin({ orderId: "ord_8f3k2", title: T, totalPaise: 1_850_000 }, c) },
  { id: "paid-conflict-buyer", who: "Collector", when: "They paid for a piece that had already gone; the money is refunded", make: (c) => paidConflictBuyer({ orderId: "ord_8f3k2", title: T, amountPaise: 1_850_000, reason: "The artwork was sold to another collector before this payment arrived." }, c) },
  { id: "paid-conflict-admin", who: "Admin", when: "A payment arrives for a piece the order can no longer have (refunded, or the refund failed)", make: (c) => paidConflictAdmin({ orderId: "ord_8f3k2", title: T, amountPaise: 1_850_000, reason: "The artwork was sold to another collector before this payment arrived.", refundStatus: "failed", providerRefundId: null }, c) },
  { id: "holding-extension-requested", who: "Admin", when: "An aggregator asks for more time", make: (c) => holdingExtensionRequested({ title: T, aggregatorName: "Kala Ghar Gallery", until: D, assurance: "A collector has seen it twice and is deciding this week.", artworkId: "art_44" }, c) },
  { id: "holding-report-filed", who: "Admin", when: "An aggregator reports a problem with a piece", make: (c) => holdingReportFiledAdmin({ title: T, aggregatorName: "Kala Ghar Gallery", artistName: "Meera Iyer", issueType: "damaged_in_transit", description: "The frame corner arrived cracked." }, c) },
  { id: "refund-failed-admin", who: "Admin", when: "An automatic reservation refund fails", make: (c) => refundFailedAdmin({ intentId: "ri_77", aggregatorName: "Kala Ghar Gallery", amountPaise: 370_000, reason: "BAD_REQUEST_ERROR: payment is not captured" }, c) },
  { id: "courier-booking-failed-admin", who: "Admin", when: "A packed order's courier could not be booked", make: (c) => courierBookingFailedAdmin({ orderId: "ord_abc123", title: T, reason: "ShipRocket order create failed (422): wrong pincode" }, c) },

  // Added 25 Dec 2026: the stages that used to pass in silence.
  { id: "phone-confirmed", who: "Everyone", when: "They confirm their phone number (on WhatsApp, this is the welcome)", make: (c) => phoneConfirmed({ name: "Priya Sharma", role: "customer", whatsapp: true }, c) },
  { id: "phone-confirmed-artist", who: "Everyone", when: "The same, for an artist", make: (c) => phoneConfirmed({ name: "Meera Iyer", role: "artist", whatsapp: true }, c) },
  { id: "phone-confirmed-aggregator", who: "Everyone", when: "The same, for an aggregator", make: (c) => phoneConfirmed({ name: "Kabir Anand", role: "aggregator", whatsapp: true }, c) },
  { id: "password-changed", who: "Everyone", when: "Their password is changed with the emailed code", make: () => passwordChanged({ name: "Priya Sharma", role: "customer", at: D }) },
  { id: "deletion-requested", who: "Everyone", when: "They ask for their account to be deleted", make: () => deletionRequested({ role: "customer" }) },
  { id: "deletion-declined", who: "Everyone", when: "An admin declines the deletion", make: () => deletionDeclined({ role: "customer", note: "An order is still on its way to you." }) },
  { id: "enquiry-received", who: "Everyone", when: "Someone writes through the public contact form", make: (c) => enquiryReceived({ name: "Rohan Kapoor" }, c) },
  { id: "weekly-digest", who: "Everyone", when: "Monday morning, if they switched the weekly digest on and there is something new", make: (c) => weeklyDigest({ name: "Priya Sharma", role: "customer", total: 6, pieces: [{ title: T, artist: "Meera Iyer" }, { title: "Monsoon Study", artist: "Arjun Mehta" }] }, c) },
  { id: "loan-ended", who: "Collector", when: "The owner ends a display loan early (both sides hear)", make: (c) => loanEnded({ artworkId: "art_44", title: T, ownerName: "Arjun Mehta", borrowerName: "Priya Sharma", forOwner: false }, c) },
  { id: "order-out-for-delivery", who: "Collector", when: "The courier has it out for delivery", make: (c) => outForDelivery({ orderId: "ord_8f3k2", title: T }, c) },
  { id: "setup-reminder", who: "Artist", when: "Setup is unfinished 2 days after joining, and once more at 7 days (aggregators too)", make: (c) => setupReminder({ name: "Meera Iyer", role: "artist", step: "sign the artist agreement", path: "/dashboard/profile" }, c) },
  { id: "check-submitted", who: "Artist", when: "They submit KYC, GSTIN or bank details (aggregators too)", make: (c) => checkSubmitted({ kind: "kyc", role: "artist" }, c) },
  { id: "sold-elsewhere", who: "Artist", when: "They mark a piece as sold outside GalleryZone", make: (c) => soldElsewhereArtist({ title: T, amountPaise: 240_000 }, c) },
  { id: "settlement-paid", who: "Artist", when: "An admin marks a settlement or resale royalty as paid", make: (c) => settlementPaid({ amountPaise: 1_480_000, royalty: false, reference: "HDFC2291" }, c) },
  { id: "holding-arrived", who: "Aggregator", when: "The courier delivers a reserved piece to their venue", make: (c) => holdingArrived({ title: T, until: D }, c) },
  { id: "holding-recalled", who: "Aggregator", when: "An admin calls a piece back (the artist hears it is returning)", make: (c) => holdingRecalled({ title: T, advancePaise: 370_000 }, c) },
  { id: "remittance-due", who: "Aggregator", when: "A cash sale's payment is due within 2 days", make: (c) => remittanceReminder({ title: T, amountPaise: 2_100_000, dueAt: D, overdue: false }, c) },
  { id: "remittance-overdue", who: "Aggregator", when: "That date has passed and it is still unpaid", make: (c) => remittanceReminder({ title: T, amountPaise: 2_100_000, dueAt: D, overdue: true }, c) },
  { id: "check-submitted-admin", who: "Admin", when: "Someone submits KYC, GSTIN or bank details", make: (c) => checkSubmittedAdmin({ kind: "gst", name: "Kala Ghar Gallery", role: "aggregator" }, c) },
  { id: "deletion-requested-admin", who: "Admin", when: "Someone asks for their account to be deleted", make: (c) => deletionRequestedAdmin({ name: "Priya Sharma", reason: "I no longer use it." }, c) },
  { id: "sold-elsewhere-admin", who: "Admin", when: "An artist marks a piece as sold elsewhere", make: (c) => soldElsewhereAdmin({ title: T, artistName: "Meera Iyer", amountPaise: 240_000 }, c) },
  { id: "delivery-problem-admin", who: "Admin", when: "The courier reports a failed, lost, damaged or returning parcel", make: (c) => deliveryProblemAdmin({ reference: "order-ord_8f3k2", title: T, problem: "ndr", courierStatus: "UNDELIVERED" }, c) },
  { id: "enquiry-admin", who: "Admin", when: "A message arrives through the public contact form", make: (c) => enquiryAdmin({ type: "collaboration", name: "Rohan Kapoor", email: "rohan@example.in", senderRole: "collector", message: "I'd like to talk about an exhibition." }, c) },
];

export function courierBookingFailedAdmin(i: { orderId: string; title: string; reason: string }, c: Ctx): Content {
  return {
    whatsapp: wa("team_alert", `no courier could be booked for ${i.title}`),
    subject: `Courier not booked: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "A courier needs booking",
      paragraphs: [
        rich`${strong(i.title)} is packed, but no courier is coming for it yet. Booking is retried automatically for 24 hours. If it keeps failing, the order is flagged for you to retry, or to book by hand and enter the AWB.`,
      ],
      details: [["Order", i.orderId]],
      note: { label: "What happened", text: i.reason },
      cta: { label: "Open orders", url: `${c.site}/admin/orders` },
    },
  };
}

// --- Oeuvre (galleryzone.art) ---------------------------------------------
//
// Every email here points at the Oeuvre site (c.oeuvreSite) rather than
// the marketplace, so "Open" buttons land users in the right product.
// Audience is "collector" because Oeuvre users are collectors first; if
// an existing artist / aggregator opts in, this audience framing still
// reads right ("you own …", "your passport").

/** Welcome to Oeuvre — fires on first successful /v2/oeuvre/enable call. */
export function oeuvreEnabled(i: { name: string }, c: Ctx): Content {
  const hello = first(i.name);
  return {
    subject: "Welcome to Oeuvre",
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: "Self-custody is on for your account.",
      heading: `Welcome to Oeuvre, ${hello}`,
      paragraphs: [
        "Oeuvre is now enabled on your account. You can register the pieces in your personal collection, link an NFC tag to each one, and transfer ownership to another Oeuvre user with the chain of custody preserved.",
        "The passport you create for each piece is stamped the moment you save and resolves when the NFC tag is scanned.",
      ],
      cta: { label: "Open Oeuvre", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Sent to the recipient AFTER the sender has captured the 5% resale
 *  fee — that's the point at which they can actually accept. Before the
 *  fee, we don't email the recipient at all; a confusing "accept this"
 *  that 409s on click is worse than silence. */
export function oeuvreTransferReceived(
  i: { title: string; senderName: string; expiresAt: Date; transferId: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_transfer_received", i.title, i.senderName, longDate(i.expiresAt)),
    subject: `${q(i.senderName)} wants to transfer ${q(short(i.title))} to you`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: `Accept or reject by ${longDate(i.expiresAt)}.`,
      heading: "An artwork is on its way to your collection",
      paragraphs: [
        rich`${strong(i.senderName)} has transferred ${q(i.title)} to you on Oeuvre. The sender has already paid the 5% transfer fee, so you can accept the piece into your collection right now.`,
        rich`This transfer expires on ${strong(longDate(i.expiresAt))}; after that you'll need a new one from the sender.`,
      ],
      cta: { label: "Review the transfer", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre/transfers/${i.transferId}` },
    },
  };
}

/** Sender's receipt when a transfer is initiated. Spells out the fee
 *  that's now due — the recipient is NOT told anything until that fee
 *  is paid, so the sender needs to know this is the next step and
 *  nothing happens for the other party until they complete it. */
export function oeuvreTransferSent(
  i: { title: string; recipientContact: string; expiresAt: Date; transferId: string; feeAmountPaise: number; givingPricePaise: number },
  c: Ctx,
): Content {
  const fee = `₹${(i.feeAmountPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const price = `₹${(i.givingPricePaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    whatsapp: wa("oeuvre_fee_due", i.title, fee),
    subject: `Pay ${fee} to complete your transfer of ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: `${fee} fee due. Recipient is notified once you pay.`,
      heading: "One step left — pay the transfer fee",
      paragraphs: [
        rich`You've started a transfer of ${q(i.title)} to ${strong(i.recipientContact)} at ${strong(price)}. We won't notify them to accept until you've paid the ${strong(fee)} transfer fee — that way they never see an invitation they can't act on.`,
        rich`The fee breaks down as 2% artist royalty (back to you as the registered artist of this piece) and 3% GalleryZone platform. You have until ${strong(longDate(i.expiresAt))} to complete payment before the transfer expires.`,
      ],
      cta: { label: `Pay ${fee} now`, url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre/transfers/${i.transferId}/pay-fee` },
    },
  };
}

/** Invitation copy sent to a recipient without an account AFTER the
 *  sender has paid the fee. Pre-fee-paid, we don't email the invitee
 *  for the same reason we don't email a signed-in recipient: there's
 *  nothing they can do yet. */
export function oeuvreTransferInvite(
  i: { title: string; senderName: string; expiresAt: Date },
  c: Ctx,
): Content {
  return {
    subject: `${q(i.senderName)} is sending you ${q(short(i.title))} on Oeuvre`,
    category: "transactional",
    layout: {
      audience: "anyone",
      preheader: "Create a free Oeuvre account to accept.",
      heading: "You've been offered a transfer of ownership",
      paragraphs: [
        rich`${strong(i.senderName)} has transferred ${q(i.title)} to you on Oeuvre, GalleryZone's self-custody collector platform. The sender has already paid the transfer fee, so the piece is waiting for you to accept.`,
        rich`To accept, create a free account with this email address — the transfer will be linked to it automatically. The invitation expires on ${strong(longDate(i.expiresAt))}.`,
      ],
      cta: { label: "Create my account", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/sign-up` },
    },
  };
}

/** Sender's receipt when the 5% resale fee is captured — confirms the
 *  split and tells them the recipient has now been notified. Separate
 *  from the initiated-sent email so a resumed checkout (where the
 *  initiated email already fired days ago) still gets a close-out. */
export function oeuvreTransferFeePaidSender(
  i: { title: string; recipientContact: string; feeAmountPaise: number; artistRoyaltyPaise: number; platformFeePaise: number; givingPricePaise: number },
  c: Ctx,
): Content {
  const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    whatsapp: wa("oeuvre_fee_paid", i.title, inr(i.feeAmountPaise)),
    subject: `Transfer fee paid — ${q(i.recipientContact)} can accept ${q(short(i.title))} now`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: `${inr(i.feeAmountPaise)} captured. Waiting for recipient.`,
      heading: "Fee received — waiting on the recipient",
      paragraphs: [
        rich`Thanks — we've captured the ${strong(inr(i.feeAmountPaise))} transfer fee on your resale of ${q(i.title)} at ${strong(inr(i.givingPricePaise))}. ${strong(i.recipientContact)} has been notified and can accept ownership now.`,
        rich`For your records: ${strong(inr(i.artistRoyaltyPaise))} of the fee is credited to you as the registered artist of this piece (2% royalty), and ${strong(inr(i.platformFeePaise))} to GalleryZone (3% platform). The artist share will be included in your next Oeuvre payout.`,
      ],
      cta: { label: "View my transfers", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Recipient accepted — sender copy. */
export function oeuvreTransferAcceptedSender(
  i: { title: string; recipientName: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_transfer_done", i.title, i.recipientName),
    subject: `${q(i.recipientName)} accepted ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: "Ownership has shifted on the passport.",
      heading: "Transfer accepted",
      paragraphs: [
        rich`${strong(i.recipientName)} has accepted ownership of ${q(i.title)}. The public passport now shows them as the current owner and keeps your name in the chain of custody.`,
      ],
      cta: { label: "View my collection", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Recipient accepted — recipient confirmation. */
export function oeuvreTransferAcceptedRecipient(
  i: { title: string; senderName: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_transfer_done", i.title, "you"),
    subject: `Welcome to ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "This piece is yours now",
      paragraphs: [
        rich`${strong(i.senderName)} has transferred ${q(i.title)} to you on Oeuvre. It's now in your collection and the public passport reflects the change.`,
      ],
      cta: { label: "Open my collection", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Recipient rejected — sender copy. */
export function oeuvreTransferRejected(
  i: { title: string; recipientName: string; reason: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_transfer_not_done", i.title, `declined by ${i.recipientName}`),
    subject: `${q(i.recipientName)} declined ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "The transfer was declined",
      paragraphs: [
        rich`${strong(i.recipientName)} declined your transfer of ${q(i.title)}. The piece stays in your collection.`,
      ],
      note: { label: "Their reason", text: i.reason },
      cta: { label: "Open my collection", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Sender cancelled a pending transfer — recipient copy. */
export function oeuvreTransferCancelled(
  i: { title: string; senderName: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_transfer_not_done", i.title, `cancelled by ${i.senderName}`),
    subject: `${q(i.senderName)} cancelled the transfer of ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "A pending transfer was cancelled",
      paragraphs: [
        rich`${strong(i.senderName)} has cancelled their pending transfer of ${q(i.title)} to you. Nothing changes on your end; if they re-send, you'll hear about it again.`,
      ],
      cta: { label: "Open Oeuvre", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** The 30-day window ran out before anyone decided. Both parties hear. */
/** Oeuvre resale-royalty payout — request receipt (user side). */
export function oeuvreWithdrawalRequested(
  i: { amountPaise: number },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_payout_requested", inr(i.amountPaise)),
    subject: `Oeuvre payout request received: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "We've received your Oeuvre payout request",
      paragraphs: [
        rich`${strong(inr(i.amountPaise))} from your Oeuvre artist-royalty balance. GalleryZone reviews and remits within 2 working days; the money lands in the bank account on your profile.`,
      ],
      cta: { label: "View my earnings", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre/earnings` },
    },
  };
}

export function oeuvreWithdrawalRequestedAdmin(
  i: { name: string; amountPaise: number },
  c: Ctx,
): Content {
  return {
    subject: `Oeuvre payout to approve: ${inr(i.amountPaise)} for ${q(i.name)}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "Oeuvre payout awaiting approval",
      paragraphs: [
        rich`${strong(i.name)} has requested a payout of ${strong(inr(i.amountPaise))} from their Oeuvre resale-royalty balance.`,
      ],
      cta: { label: "Open Oeuvre payouts", url: `${c.site}/admin/oeuvre/withdrawals` },
    },
  };
}

export function oeuvreWithdrawalPaid(
  i: { amountPaise: number; utr: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_payout_sent", inr(i.amountPaise)),
    subject: `Oeuvre payout sent: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "collector",
      preheader: `UTR ${i.utr || "(not provided)"}`,
      heading: "Your Oeuvre payout has been sent",
      paragraphs: [
        rich`${strong(inr(i.amountPaise))} has been transferred to the bank account on your profile. It usually appears within 1 working day.`,
        i.utr
          ? rich`Bank reference (UTR): ${strong(i.utr)}`
          : "We didn't receive a UTR from Razorpay — if the money doesn't appear within 2 working days, reply to this email with a screenshot of your bank statement for the day.",
      ],
      cta: { label: "View my earnings", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre/earnings` },
    },
  };
}

export function oeuvreWithdrawalFailed(
  i: { amountPaise: number; reason: string },
  c: Ctx,
): Content {
  return {
    whatsapp: wa("oeuvre_payout_not_sent", inr(i.amountPaise)),
    subject: `Oeuvre payout couldn't be sent: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "We couldn't send your Oeuvre payout",
      paragraphs: [
        rich`${strong(inr(i.amountPaise))} couldn't be transferred to your bank account. Razorpay reported: ${strong(i.reason)}.`,
        "The amount is back in your Oeuvre earnings. Check the bank account on your profile (account number + IFSC + holder name match what your bank has on file) and request the payout again.",
      ],
      cta: { label: "Check my profile", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/profile` },
    },
  };
}

export function oeuvreWithdrawalDecided(
  i: { amountPaise: number; approved: boolean },
  c: Ctx,
): Content {
  return {
    whatsapp: wa(i.approved ? "oeuvre_payout_sent" : "oeuvre_payout_not_sent", inr(i.amountPaise)),
    subject: i.approved
      ? `Oeuvre payout sent: ${inr(i.amountPaise)}`
      : `Oeuvre payout not approved: ${inr(i.amountPaise)}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: i.approved ? "Your Oeuvre payout has been sent" : "Your Oeuvre payout wasn't approved",
      paragraphs: [
        i.approved
          ? "The money has been transferred to the bank account on your profile. Allow 1 to 2 working days to appear."
          : "The amount is back in your Oeuvre earnings. Reply to this email if you'd like to know why.",
      ],
      cta: { label: "View my earnings", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre/earnings` },
    },
  };
}

export function oeuvreTransferExpired(
  i: { title: string; counterpartName: string; forSender: boolean },
  c: Ctx,
): Content {
  const subject = i.forSender
    ? `Your transfer of ${q(short(i.title))} expired`
    : `The transfer of ${q(short(i.title))} expired`;
  const paragraph = i.forSender
    ? rich`Your transfer of ${q(i.title)} to ${strong(i.counterpartName)} expired without being accepted. The piece stays in your collection; you can initiate a new transfer any time.`
    : rich`The transfer of ${q(i.title)} from ${strong(i.counterpartName)} expired without being accepted. If they re-send, you'll hear about it again.`;
  return {
    whatsapp: wa("oeuvre_transfer_not_done", i.title, "not accepted in time"),
    subject,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "This transfer has expired",
      paragraphs: [paragraph],
      cta: { label: "Open Oeuvre", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

// --- Oeuvre review lifecycle -------------------------------------------

/** User just submitted a piece for review — confirms receipt. */
export function oeuvreSubmittedForReview(i: { title: string }, c: Ctx): Content {
  return {
    whatsapp: wa("oeuvre_piece_received", i.title),
    subject: `We've got your submission: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "Submission received",
      paragraphs: [
        rich`Thanks for submitting ${q(i.title)}. Our team will review it and get back to you shortly — usually within a business day.`,
        "Once approved, you'll be able to link an NFC tag and your piece gets a public passport.",
      ],
      cta: { label: "View my collection", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Admin got a submission — queue nudge. */
export function oeuvreSubmittedForReviewAdmin(
  i: { title: string; ownerName: string; artworkId: string },
  c: Ctx,
): Content {
  return {
    subject: `New Oeuvre submission: ${q(short(i.title))}`,
    category: "transactional",
    layout: {
      audience: "admin",
      heading: "An Oeuvre piece is waiting for review",
      paragraphs: [
        rich`${strong(i.ownerName)} submitted ${q(i.title)} for Oeuvre review.`,
      ],
      cta: { label: "Open the review queue", url: `${c.site}/admin/oeuvre/artworks` },
    },
  };
}

/** Admin approved — owner can now link NFC + see passport. */
export function oeuvreApproved(i: { title: string }, c: Ctx): Content {
  return {
    whatsapp: wa("oeuvre_piece_approved", i.title),
    subject: `Approved: ${q(short(i.title))} is live on Oeuvre`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "Your piece is approved",
      paragraphs: [
        rich`${q(i.title)} is approved and ready. You can now link an NFC tag — once attached, scanning it opens the piece's public passport.`,
      ],
      cta: { label: "Open the piece", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}

/** Admin rejected — owner edits + resubmits. */
export function oeuvreRejected(i: { title: string; reason: string }, c: Ctx): Content {
  return {
    whatsapp: wa("oeuvre_piece_returned", i.title, i.reason),
    subject: `${q(short(i.title))} needs changes`,
    category: "transactional",
    layout: {
      audience: "collector",
      heading: "A quick change is needed before we can approve",
      paragraphs: [
        rich`We've reviewed ${q(i.title)} and it needs a small change before it can go live on Oeuvre.`,
      ],
      note: { label: "What to fix", text: i.reason },
      cta: { label: "Edit & resubmit", url: `${c.oeuvreSite ?? "https://galleryzone.art"}/oeuvre` },
    },
  };
}
