// Every WhatsApp message GalleryZone sends, word for word as submitted to Meta.
//
// WhatsApp only lets a business start a conversation with a template Meta has
// approved, so the text here and the text in WhatsApp Manager must match. Change
// the words here, then run `npm run whatsapp:templates -- --submit` to send the
// new wording for approval. {{1}}, {{2}} are the parts that change.
//
// Each email's template (templates.ts) names its WhatsApp message with wa(...),
// so the two are written side by side and sent for the same event.
//
// Meta's rules the check enforces: a message can't start or end with a variable,
// and a variable can't hold a line break. Reasons typed by a person are cut short.

export interface WhatsAppTemplate {
  body: string;
  /** The label of the button that opens the page the email's button opens. Absent: no button. */
  button?: string;
  /** The button opens galleryzone.art (Oeuvre) instead of galleryzone.in. */
  oeuvre?: true;
  /** Needs the person's yes to news and reminders, not only to updates. Meta charges more for these. */
  marketing?: true;
}

export const FOOTER = "Reply STOP to turn off WhatsApp updates";
/** Names in WhatsApp Manager. A rejected or reworded template can't reuse its name for 30 days: raise the version then. */
export const metaName = (name: string): string => `gz_${name}_v1`;

const t = <K extends string>(all: Record<K, WhatsAppTemplate>): Record<K, WhatsAppTemplate> => all;

export const whatsappTemplates = t({
  // ── Account ──
  welcome_collector: { body: "Welcome to GalleryZone, {{1}}! Your number is confirmed. We'll send your order, delivery and certificate updates here.", button: "Open GalleryZone" },
  welcome_artist: { body: "Welcome to GalleryZone, {{1}}! Your number is confirmed. Next: sign the artist agreement, complete your profile, and list your first artwork. We'll send sale, pickup and payout updates here.", button: "Continue setup" },
  welcome_aggregator: { body: "Welcome to GalleryZone, {{1}}! Your number is confirmed. Next: sign the aggregator agreement and get your GSTIN verified, then you can reserve artworks. We'll send reservation, delivery and payment updates here.", button: "Continue setup" },
  setup_reminder: { body: "Hi {{1}}, your GalleryZone account is almost ready. Next step: {{2}}. It only takes a few minutes.", button: "Continue setup" },
  password_changed: { body: "Your GalleryZone password was changed on {{1}}. If this wasn't you, reset your password now and contact support." },
  bank_changed: { body: "The payout bank account on your GalleryZone profile was changed. It is now: {{1}}. If this wasn't you, contact support straight away.", button: "Check my profile" },
  account_suspended: { body: "Your GalleryZone account has been {{1}}. If you think this is a mistake, reply to the email we've sent you and we'll look again." },
  account_restored: { body: "Your GalleryZone account is active again and you can sign in as normal." },
  account_request_received: { body: "We've received your request to {{1}} your GalleryZone account. Our team will review it and let you know." },
  account_request_declined: { body: "We couldn't {{1}} your GalleryZone account yet, usually because something is still open. The email we've sent you has the details." },
  account_closed: { body: "Your GalleryZone account has been {{1}} as you asked. Thank you for being part of GalleryZone." },
  support_received: { body: "We've got your message about \"{{1}}\". Someone from GalleryZone will reply by email, usually within one working day.", button: "View my messages" },

  // ── Checks and agreements ──
  check_submitted: { body: "We've received your {{1}} for review. We'll message you as soon as it has been checked.", button: "Open my profile" },
  check_approved: { body: "Good news: your {{1}} has been verified on GalleryZone.", button: "Open my profile" },
  check_rejected: { body: "Your {{1}} needs another look. Reason: {{2}}. Please correct it on your profile and send it again.", button: "Open my profile" },
  agreement_signed: { body: "You've signed the GalleryZone {{1}} agreement (version {{2}}). A copy of the details is in your email.", button: "Open my profile" },

  // ── Artworks (artists) ──
  artwork_submitted: { body: "We've received your artwork \"{{1}}\". Our team is reviewing it and we'll message you when it's decided.", button: "View my artworks" },
  artwork_live: { body: "Your artwork \"{{1}}\" is approved and live on the GalleryZone marketplace.", button: "See the listing" },
  artwork_returned: { body: "Your artwork \"{{1}}\" needs a change before it can go live. Reviewer's note: {{2}}. Edit it and send it again.", button: "Edit the artwork" },
  artwork_delisted: { body: "Your artwork \"{{1}}\" has been removed from the GalleryZone marketplace. The email we've sent you has the details.", button: "Open my artworks" },
  nfc_reminder: { body: "The NFC tag for \"{{1}}\" is not locked yet. The piece can't be dispatched until it is. Open the GalleryZone app, choose the piece and tap the chip.", button: "See my pieces" },
  certificate_requested: { body: "A collector, {{2}}, has asked for a signed paper certificate for \"{{1}}\". Please sign it, post it, and mark it sent in your dashboard.", button: "Open requests" },
  certificate_sent: { body: "The signed paper certificate for \"{{1}}\" is on its way to you. The courier reference is {{2}}, for tracking.", button: "See my collection" },
  blog_published: { body: "Your post \"{{1}}\" is now published on GalleryZone.", button: "Read it" },
  blog_returned: { body: "Your post \"{{1}}\" needs a change before we can publish it. The reviewer's note is in your email.", button: "Open my posts" },
  sold_elsewhere_received: { body: "You marked \"{{1}}\" as sold outside GalleryZone, so it has left the marketplace. The fee under review is {{2}}. We'll message you with the decision.", button: "View my earnings" },
  external_fee_decided: { body: "The outside-sale fee for \"{{1}}\" ({{2}}) has been {{3}} by our team.", button: "View my earnings" },

  // ── Orders (collectors) ──
  order_placed: { body: "Thank you! Your payment of {{2}} for \"{{1}}\" is received and your order is placed. We'll keep you posted here.", button: "View my order" },
  order_confirmed: { body: "Your order for \"{{1}}\" is confirmed with the artist. Next, it will be packed.", button: "View my order" },
  order_packed: { body: "Your artwork \"{{1}}\" is packed and ready for the courier.", button: "View my order" },
  order_shipped: { body: "Your artwork \"{{1}}\" is on its way to you with {{2}}. We'll message you again when it's out for delivery.", button: "View my order" },
  order_out_for_delivery: { body: "Your artwork \"{{1}}\" is out for delivery today. Please keep your phone nearby, and record a video while you open the parcel.", button: "View my order" },
  order_delivered: { body: "Your artwork \"{{1}}\" has been delivered. Its certificate and passport are in your account. Tap the NFC chip on the piece with your phone to open them.", button: "View my order" },
  order_cancelled: { body: "Your order for \"{{1}}\" has been cancelled. If you were charged, the refund is on its way to your original payment method.", button: "View my order" },
  payment_failed: { body: "Your payment of {{2}} for \"{{1}}\" didn't go through. You can try again from your order page.", button: "Try again" },
  order_refund: { body: "We're sorry, \"{{1}}\" was no longer available when your payment arrived. {{2}} is being refunded to your original payment method.", button: "Browse artworks" },
  cart_reminder: { body: "You left \"{{1}}\" in your GalleryZone cart. Each piece is one of a kind, and we can't hold it for you.", button: "Return to my cart", marketing: true },

  // ── Sales (artists) ──
  sale_marketplace: { body: "Your artwork \"{{1}}\" has sold on GalleryZone for {{2}}! Check the packing guide in your email, then confirm the order in your dashboard.", button: "Open my orders" },
  sale_confirmed: { body: "The order for \"{{1}}\" is confirmed. Please pack it and tap \"Ready to ship\" in your dashboard so we can book the courier.", button: "Open my orders" },
  sale_shipped: { body: "The artwork you sold, \"{{1}}\", is on its way to its new owner.", button: "Open my orders" },
  sale_delivered: { body: "The artwork you sold, \"{{1}}\", has been delivered to its new owner.", button: "Open my orders" },
  sale_cancelled: { body: "The order for your artwork \"{{1}}\" was cancelled, so the piece returns to the marketplace.", button: "Open my orders" },
  sale_at_gallery: { body: "Your artwork \"{{1}}\" has sold at {{2}}, a GalleryZone partner gallery!", button: "Open my orders" },

  // ── Ownership ──
  transfer_invite: { body: "You have an offer on GalleryZone: {{2}} wants to {{3}} \"{{1}}\" to you. Open the link to review it, then accept or decline.", button: "Review it" },
  transfer_fee_due: { body: "Good news: {{2}} accepted your transfer of \"{{1}}\". Pay the transfer fee of {{3}} to finish it.", button: "Pay the fee" },
  transfer_accepted: { body: "Good news: {{2}} accepted \"{{1}}\". Its passport now shows the change.", button: "See the passport" },
  transfer_not_done: { body: "The offer of \"{{1}}\" was {{2}}. Nothing has changed for this artwork." },
  loan_ended: { body: "The display period for \"{{1}}\" has ended. Its owner is {{2}}. Please arrange the return with each other." },

  // ── Galleries (aggregators) ──
  holding_reserved: { body: "Your reservation of \"{{1}}\" is confirmed. We received your advance of {{2}}. We'll tell you when the piece is on its way.", button: "Open my collection" },
  holding_reserved_artist: { body: "Your artwork \"{{1}}\" has been reserved for display by {{2}}. Please make sure its NFC tag is locked and the piece is ready to pack.", button: "See this piece" },
  pickup_booked_artist: { body: "The courier pickup is being arranged for \"{{1}}\", which is going to a partner gallery. The delivery challan and packing guide are in your email.", button: "View this artwork" },
  holding_dispatched: { body: "The artwork \"{{1}}\" by {{2}} is on its way to your venue. The delivery challan is in your email.", button: "Open my collection" },
  holding_arrived: { body: "The artwork \"{{1}}\" was delivered to your venue. Your display period runs until {{2}}. Please check the piece and report any damage today.", button: "Open my collection" },
  holding_10_days_left: { body: "There are 10 days left to display \"{{1}}\". You can record a sale, ask for more time, or get ready to return it.", button: "Open my collection" },
  holding_ended: { body: "Your display period for \"{{1}}\" has ended. Your advance of {{2}} is released to your earnings. Please pack the piece using the guide in your email.", button: "See my earnings" },
  holding_extension: { body: "Your request to keep \"{{1}}\" longer was {{2}}. The details are in your email.", button: "Open my collection" },
  holding_returned: { body: "Your return of \"{{1}}\" is recorded. Your advance of {{2}} is released to your earnings.", button: "See my earnings" },
  holding_returned_artist: { body: "Your artwork \"{{1}}\" is coming back from {{2}} and returns to the marketplace.", button: "See this piece" },
  holding_recalled: { body: "GalleryZone has called back \"{{1}}\" from display. The email we've sent you says what happens next.", button: "Open my collection" },
  report_resolved: { body: "Your problem report about \"{{1}}\" has been resolved. The answer is in your email.", button: "Open my collection" },
  gallery_sale_recorded: { body: "Your sale of \"{{1}}\" for {{2}} is recorded. The next steps are in your email.", button: "Open my sales" },
  remittance_due: { body: "A reminder: {{2}} from your cash sale of \"{{1}}\" is due to GalleryZone by {{3}}. You can pay it from your settlements page.", button: "Pay now" },
  remittance_overdue: { body: "The {{2}} from your cash sale of \"{{1}}\" was due on {{3}} and has not reached us. Please pay it from your settlements page.", button: "Pay now" },

  // ── Money ──
  payment_received: { body: "We've received your {{1}} of {{2}}. The receipt is in your email.", button: "Open my account" },
  reservation_refund: { body: "We couldn't complete your reservation, so {{1}} is being refunded to your original payment method.", button: "Browse artworks" },
  withdrawal_requested: { body: "We've received your request to withdraw {{1}}. We'll message you when it's decided.", button: "View my earnings" },
  payout_sent: { body: "Your payout of {{1}} has been sent to the bank account on your profile. It can take 1 to 2 working days to appear.", button: "View my earnings" },
  payout_not_sent: { body: "Your payout of {{1}} was not sent, and the money is back in your GalleryZone earnings. The email we've sent you has the details.", button: "View my earnings" },

  // ── Oeuvre (galleryzone.art) ──
  oeuvre_piece_received: { body: "We've received \"{{1}}\" for review on Oeuvre. We'll message you when it's decided.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_piece_approved: { body: "Your piece \"{{1}}\" is approved on Oeuvre. You can now link its NFC tag.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_piece_returned: { body: "Your piece \"{{1}}\" needs a change before we can approve it on Oeuvre. What to fix: {{2}}. Edit it and send it again.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_fee_due: { body: "One step left to transfer \"{{1}}\" on Oeuvre: pay the {{2}} transfer fee. We'll tell the other person once it's paid.", button: "Pay the fee", oeuvre: true },
  oeuvre_fee_paid: { body: "We've received your {{2}} transfer fee for \"{{1}}\". The other person can now accept it.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_transfer_received: { body: "The artwork \"{{1}}\" is being transferred to you on Oeuvre by {{2}}. Accept or decline it by {{3}}, or the transfer will lapse.", button: "Review it", oeuvre: true },
  oeuvre_transfer_done: { body: "The Oeuvre transfer of \"{{1}}\" is complete. The new owner is {{2}}, and the passport shows it.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_transfer_not_done: { body: "The Oeuvre transfer of \"{{1}}\" was {{2}}, so ownership has not changed.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_payout_sent: { body: "Your Oeuvre payout of {{1}} has been sent to the bank account on your profile.", button: "View my earnings", oeuvre: true },
  oeuvre_payout_not_sent: { body: "Your Oeuvre payout of {{1}} was not sent, and the money is back in your Oeuvre earnings. The email we've sent you has the details.", button: "Open Oeuvre", oeuvre: true },
  oeuvre_payout_requested: { body: "We've received your request to withdraw {{1}} from Oeuvre. We'll message you when it's decided.", button: "View my earnings", oeuvre: true },

  // ── GalleryZone's own team: only what can't wait ──
  team_alert: { body: "GalleryZone team alert: {{1}}. Please open the admin console and act on it.", button: "Open admin" },
});

export type WhatsAppTemplateName = keyof typeof whatsappTemplates;

/** One message, ready to send: which template, and what goes in its gaps. */
export interface WhatsAppContent {
  template: WhatsAppTemplateName;
  vars: string[];
}

const VAR_MAX = 160;
/** Meta refuses a variable that is empty or holds a line break, a tab or a run of spaces. Pure. */
export function cleanVar(value: string): string {
  // The template brings its own full stop.
  const one = value.replace(/\s+/g, " ").trim().replace(/(?<!\.)\.$/, "");
  return one.length > VAR_MAX ? `${one.slice(0, VAR_MAX - 1).trimEnd()}…` : one || "not given";
}

/** Names the WhatsApp message that goes with an email. */
export const wa = (template: WhatsAppTemplateName, ...vars: string[]): WhatsAppContent => ({ template, vars: vars.map(cleanVar) });

/** How many different variables a body has. */
export const varCount = (body: string): number => new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;

/** The message as the person reads it. */
export function preview(message: WhatsAppContent): string {
  return whatsappTemplates[message.template].body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => message.vars[Number(n) - 1] ?? "?");
}

/**
 * What goes after the site's address in the button link, or null when the link
 * can't be used: another site's, or one that carries a one-time code (a code
 * for the email address must only ever travel by email). Pure.
 */
export function linkSuffix(url: string | undefined, base: string): string | null {
  if (!url || !(url === base || url.startsWith(`${base}/`)) || carriesSecret(url)) return null;
  return url.slice(base.length + 1);
}

/** A link that signs, confirms or resets something by itself. */
export const carriesSecret = (url: string): boolean => /[?&](token|oobCode|code)=/i.test(url);

/** The body of Meta's "send a message" call. The button falls back to the home page, since the template always has one. */
export function buildTemplateMessage(to: string, message: WhatsAppContent, suffix: string | null) {
  const template = whatsappTemplates[message.template];
  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: metaName(message.template),
      language: { code: "en" },
      components: [
        ...(message.vars.length ? [{ type: "body", parameters: message.vars.map((text) => ({ type: "text", text })) }] : []),
        ...(template.button ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: suffix || "?from=whatsapp" }] }] : []),
      ],
    },
  };
}

/** What Meta needs to approve one template. `samples` are example values, which it insists on. */
export function submission(name: WhatsAppTemplateName, samples: string[], sites: { site: string; oeuvreSite: string }) {
  const template = whatsappTemplates[name];
  const base = template.oeuvre ? sites.oeuvreSite : sites.site;
  return {
    name: metaName(name),
    language: "en",
    category: template.marketing ? "MARKETING" : "UTILITY",
    components: [
      { type: "BODY", text: template.body, ...(samples.length ? { example: { body_text: [samples] } } : {}) },
      { type: "FOOTER", text: FOOTER },
      ...(template.button ? [{ type: "BUTTONS", buttons: [{ type: "URL", text: template.button, url: `${base}/{{1}}`, example: [`${base}/account`] }] }] : []),
    ],
  };
}

/** "STOP" and the words people use for it. Only a message that is nothing else counts. Pure. */
export function optOutOrIn(text: string): "out" | "in" | null {
  const word = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (["stop", "unsubscribe", "stop updates", "cancel updates", "band karo", "बंद"].includes(word)) return "out";
  if (["start", "subscribe", "start updates"].includes(word)) return "in";
  return null;
}
