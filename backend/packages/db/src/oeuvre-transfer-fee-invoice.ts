// Oeuvre transfer-fee tax invoice stamping.
//
// Sibling of oeuvre-registration-invoice.ts — same pattern, different
// money event. The 5% resale fee charged to the sender on every
// Oeuvre ownership transfer produces a service invoice with its own
// numbering series (GZO-T-<fy>-<seq>), stamped on first download and
// immutable after. Added 2 Jan 2027 per owner directive: "5% fees
// and registration fees required invoice applicable to both websites".
//
// Why "T" not "R" in the prefix: R = Registration already exists for
// the reg-fee invoice; T = Transfer keeps the two Oeuvre service
// invoice streams distinct at a glance.

import { FieldValue, type Firestore, Timestamp } from "firebase-admin/firestore";
import {
  Collections,
  userProfileCol,
  type OeuvreTransferDoc,
  type OeuvreTransferFeeInvoiceCounterDoc,
  type OeuvreTransferFeeInvoiceSnapshot,
  type OeuvreArtworkDoc,
  type ProfileDoc,
  type UserDoc,
} from "./collections.ts";
import { DbError } from "./errors.ts";
import { fiscalYearOf } from "./invoices.ts";
import type { SellerIdentity } from "./invoices.ts";

export class OeuvreTransferInvoiceError extends DbError {}

/** 999799 — "Other services n.e.c.". Same code as the registration
 *  fee; both are platform service supplies, not goods. */
const DEFAULT_SAC_CODE = "999799";

/** Our 5% transfer fee is charged inclusive of GST — the gateway
 *  captures the full fee, then the invoice breaks out the 18% GST
 *  on the pre-tax portion. Matches the registration-fee rate. */
const GST_RATE = 0.18;

/** "GZO-T-26-27-000001" — Oeuvre (O), Transfer (T), short-year FY
 *  pair, zero-padded 6-digit sequence. */
export function formatOeuvreTransferFeeInvoiceNumber(
  fiscalYear: string,
  seq: number,
): string {
  const short = fiscalYear.replace(/^FY\d{2}/, "");
  return `GZO-T-${short}-${String(seq).padStart(6, "0")}`;
}

function splitHalves(totalPaise: number): { cgstPaise: number; sgstPaise: number } {
  const cgstPaise = Math.floor(totalPaise / 2);
  return { cgstPaise, sgstPaise: totalPaise - cgstPaise };
}

export interface StampOeuvreTransferFeeInvoiceInput {
  transferId: string;
  seller: SellerIdentity & { cin: string | null };
}

export async function getOrCreateOeuvreTransferFeeInvoice(
  db: Firestore,
  input: StampOeuvreTransferFeeInvoiceInput,
): Promise<OeuvreTransferFeeInvoiceSnapshot> {
  const transferRef = db.collection(Collections.oeuvreTransfers).doc(input.transferId);
  const transferSnap = await transferRef.get();
  if (!transferSnap.exists) {
    throw new OeuvreTransferInvoiceError(`No transfer ${input.transferId}`);
  }
  const transfer = transferSnap.data() as OeuvreTransferDoc;
  if (transfer.feeStatus !== "paid") {
    throw new OeuvreTransferInvoiceError(
      "Transfer fee hasn't been paid yet — nothing to invoice.",
    );
  }
  if (transfer.transferFeeInvoice) {
    return transfer.transferFeeInvoice;
  }

  // Sender identity (the payer). Artwork title for the line item.
  const [senderSnap, profileSnap, artworkSnap] = await Promise.all([
    db.collection(Collections.users).doc(transfer.fromUserId).get(),
    db.doc(userProfileCol(transfer.fromUserId) + "/data").get(),
    db.collection(Collections.oeuvreArtworks).doc(transfer.artworkId).get(),
  ]);
  if (!senderSnap.exists) {
    throw new OeuvreTransferInvoiceError(`Sender ${transfer.fromUserId} has no user doc`);
  }
  const sender = senderSnap.data() as UserDoc;
  const profile = profileSnap.data() as Partial<ProfileDoc> | undefined;
  const artwork = artworkSnap.data() as OeuvreArtworkDoc | undefined;

  const buyerStateCode = profile?.pickupState?.trim().toUpperCase() ?? null;
  const country = (profile?.pickupCountry ?? "IN").toUpperCase();
  const isIntraState =
    country === "IN" &&
    buyerStateCode !== null &&
    buyerStateCode === input.seller.stateCode.toUpperCase();

  // totalPaise is the fee the sender paid (inclusive of GST).
  const totalPaise = transfer.feeAmountPaise ?? 0;
  const preTaxPaise = Math.round(totalPaise / (1 + GST_RATE));
  const gstPaise = totalPaise - preTaxPaise;
  const { cgstPaise, sgstPaise } = isIntraState
    ? splitHalves(gstPaise)
    : { cgstPaise: 0, sgstPaise: 0 };
  const igstPaise = isIntraState ? 0 : gstPaise;

  const now = new Date();
  const fiscalYear = fiscalYearOf(now);
  const counterRef = db
    .collection(Collections.oeuvreTransferFeeInvoiceCounters)
    .doc(fiscalYear);

  const allocated = await db.runTransaction(async (tx) => {
    // Re-check inside the tx.
    const inTx = (await tx.get(transferRef)).data() as OeuvreTransferDoc | undefined;
    if (inTx?.transferFeeInvoice) return inTx.transferFeeInvoice;

    const counterSnap = await tx.get(counterRef);
    const seq =
      (counterSnap.data() as OeuvreTransferFeeInvoiceCounterDoc | undefined)?.nextSeq ?? 1;
    const invoiceNumber = formatOeuvreTransferFeeInvoiceNumber(fiscalYear, seq);

    const snapshot: OeuvreTransferFeeInvoiceSnapshot = {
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
        name: sender.name,
        email: sender.email,
        addressLine1: profile?.pickupLine1 ?? null,
        addressLine2: profile?.pickupLine2 ?? null,
        city: profile?.pickupCity ?? null,
        state: profile?.pickupState ?? null,
        pincode: profile?.pickupPincode ?? null,
        country,
        gstin: profile?.gstin ?? null,
      },
      transferId: input.transferId,
      artworkId: transfer.artworkId,
      artworkTitle: artwork?.title ?? "Artwork",
      sac: DEFAULT_SAC_CODE,
      preTaxPaise,
      gstPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalPaise,
      paymentRef: transfer.feeRazorpayPaymentId ?? null,
      issuedAt: Timestamp.fromDate(now),
    };

    tx.set(counterRef, { fiscalYear, nextSeq: seq + 1 }, { merge: true });
    tx.update(transferRef, {
      transferFeeInvoice: snapshot,
    });
    return snapshot;
  });

  return allocated;
}
