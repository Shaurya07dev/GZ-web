// Oeuvre artwork registration-fee tax invoice stamping.
//
// Separate from invoices.ts (marketplace product invoices) because the
// two are different supply types: Chapter 97 goods vs a platform service.
// Different SAC code, different numbering series, different render needs
// (no shipping block, single line, no courier pass-through).
//
// Stamp happens on first download request. Idempotent — once stamped,
// the snapshot on the artwork doc is immutable and every subsequent
// download renders the same PDF, same number, same tax split. This
// matters: if we re-derived the invoice every time, a later profile
// edit (owner updates GSTIN) would retroactively change an already-
// issued tax invoice, which is not legal.

import { FieldValue, type Firestore, Timestamp } from "firebase-admin/firestore";
import {
  Collections,
  userProfileCol,
  type OeuvreArtworkDoc,
  type OeuvreRegistrationInvoiceCounterDoc,
  type OeuvreRegistrationInvoiceSnapshot,
  type ProfileDoc,
  type UserDoc,
} from "./collections.ts";
import { DbError } from "./errors.ts";
import { fiscalYearOf } from "./invoices.ts";
import type { SellerIdentity } from "./invoices.ts";

export class OeuvreInvoiceError extends DbError {}

/** 999799 — "Other services n.e.c." (not elsewhere classified), the
 *  broadest services SAC. Correct for a platform registration fee that
 *  doesn't fit any more specific heading. Client 1 Jan 2027: confirm
 *  this when the first invoice goes out; can swap to a narrower code
 *  in a later stamp without affecting already-issued invoices (old
 *  invoices keep their original SAC via the snapshot). */
const DEFAULT_SAC_CODE = "999799";

/** 18% GST on the registration fee's pre-tax portion. Matches the
 *  feeForUser rate in oeuvre.controller.ts — if that changes, change
 *  here too. */
const GST_RATE = 0.18;

/** "GZO-R-26-27-000001" — Oeuvre (O), Registration (R), 2-digit short
 *  FY pair, zero-padded 6-digit sequence. Matches the client-approved
 *  format 1 Jan 2027. */
export function formatOeuvreRegistrationInvoiceNumber(
  fiscalYear: string,
  seq: number,
): string {
  const short = fiscalYear.replace(/^FY\d{2}/, "");
  return `GZO-R-${short}-${String(seq).padStart(6, "0")}`;
}

function splitHalves(totalPaise: number): { cgstPaise: number; sgstPaise: number } {
  const cgstPaise = Math.floor(totalPaise / 2);
  return { cgstPaise, sgstPaise: totalPaise - cgstPaise };
}

export interface StampOeuvreRegistrationInvoiceInput {
  artworkId: string;
  seller: SellerIdentity & { cin: string | null };
}

/**
 * Returns the invoice snapshot for the artwork's registration fee,
 * allocating a new number on first call. Throws if the fee isn't yet
 * paid — there's nothing to invoice for an unpaid registration. Reads
 * the owner's profile for address + GSTIN; both fields fall back to
 * null when missing (most Oeuvre collectors don't have a pickup
 * address like marketplace artists do, and a B2C invoice is fine
 * without a buyer GSTIN).
 */
export async function getOrCreateOeuvreRegistrationInvoice(
  db: Firestore,
  input: StampOeuvreRegistrationInvoiceInput,
): Promise<OeuvreRegistrationInvoiceSnapshot> {
  const artworkRef = db.collection(Collections.oeuvreArtworks).doc(input.artworkId);
  const artworkSnap = await artworkRef.get();
  if (!artworkSnap.exists) {
    throw new OeuvreInvoiceError(`No artwork ${input.artworkId}`);
  }
  const artwork = artworkSnap.data() as OeuvreArtworkDoc;
  if (artwork.feeStatus !== "paid") {
    throw new OeuvreInvoiceError(
      "Registration fee hasn't been paid yet — nothing to invoice.",
    );
  }
  if (artwork.registrationInvoice) {
    return artwork.registrationInvoice;
  }

  // Resolve the buyer from the user doc + their profile. Profile may
  // be partial (collector-only users often skip the bank/address
  // section) — all address fields are optional on the snapshot for
  // exactly this reason.
  const ownerSnap = await db.collection(Collections.users).doc(artwork.ownerId).get();
  if (!ownerSnap.exists) {
    throw new OeuvreInvoiceError(`Owner ${artwork.ownerId} has no user doc`);
  }
  const owner = ownerSnap.data() as UserDoc;
  const profileSnap = await db.doc(userProfileCol(artwork.ownerId) + "/data").get();
  const profile = profileSnap.data() as Partial<ProfileDoc> | undefined;

  // Intra-state test: buyer's state two-letter code vs seller's. When
  // we don't know the buyer's state (profile incomplete), default to
  // IGST — the safest presumption for a compliance perspective is
  // "treat as inter-state" since that's the regime that wouldn't
  // under-collect tax.
  const buyerStateCode = profile?.pickupState?.trim().toUpperCase() ?? null;
  const country = (profile?.pickupCountry ?? "IN").toUpperCase();
  const isIntraState =
    country === "IN" &&
    buyerStateCode !== null &&
    buyerStateCode === input.seller.stateCode.toUpperCase();

  // pre-tax = amount / (1 + rate). The fee Razorpay collected
  // (feeAmountPaise) is the total including GST — owner saw "₹118"
  // not "₹100 + GST". So pre-tax = 118 / 1.18 = 100.
  const totalPaise = artwork.feeAmountPaise ?? 0;
  const preTaxPaise = Math.round(totalPaise / (1 + GST_RATE));
  const gstPaise = totalPaise - preTaxPaise;
  const { cgstPaise, sgstPaise } = isIntraState
    ? splitHalves(gstPaise)
    : { cgstPaise: 0, sgstPaise: 0 };
  const igstPaise = isIntraState ? 0 : gstPaise;

  const now = new Date();
  const fiscalYear = fiscalYearOf(now);
  const counterRef = db
    .collection(Collections.oeuvreRegistrationInvoiceCounters)
    .doc(fiscalYear);

  const allocated = await db.runTransaction(async (tx) => {
    // Re-check inside the tx — a parallel download request may have
    // stamped it already between our read above and here.
    const inTx = (await tx.get(artworkRef)).data() as OeuvreArtworkDoc | undefined;
    if (inTx?.registrationInvoice) return inTx.registrationInvoice;

    const counterSnap = await tx.get(counterRef);
    const seq =
      (counterSnap.data() as OeuvreRegistrationInvoiceCounterDoc | undefined)?.nextSeq ?? 1;
    const invoiceNumber = formatOeuvreRegistrationInvoiceNumber(fiscalYear, seq);

    const snapshot: OeuvreRegistrationInvoiceSnapshot = {
      number: invoiceNumber,
      fiscalYear,
      seller: {
        legalName: input.seller.legalName,
        addressLine1: input.seller.addressLine1,
        addressLine2: input.seller.addressLine2,
        city: input.seller.city,
        state: input.seller.state,
        pincode: input.seller.pincode,
        gstin: input.seller.gstin,
        stateCode: input.seller.stateCode,
        cin: input.seller.cin,
      },
      buyer: {
        name: owner.name,
        email: owner.email,
        addressLine1: profile?.pickupLine1 ?? null,
        addressLine2: profile?.pickupLine2 ?? null,
        city: profile?.pickupCity ?? null,
        state: profile?.pickupState ?? null,
        pincode: profile?.pickupPincode ?? null,
        country,
        gstin: profile?.gstin ?? null,
      },
      artworkId: input.artworkId,
      artworkTitle: artwork.title,
      sac: DEFAULT_SAC_CODE,
      preTaxPaise,
      gstPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalPaise,
      currency: artwork.feeCurrency ?? "INR",
      paymentRef: artwork.feeRazorpayPaymentId ?? null,
      issuedAt: Timestamp.fromDate(now),
    };

    tx.set(counterRef, { fiscalYear, nextSeq: seq + 1 }, { merge: true });
    tx.update(artworkRef, {
      registrationInvoice: snapshot,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return snapshot;
  });

  return allocated;
}
