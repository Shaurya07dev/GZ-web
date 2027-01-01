// Two sample tax invoices, pre-launch QA.
//
//   01 — the user's REAL downloaded invoice content, just:
//          * renumbered GZ/26-27/000002 -> GZ/26-27/000001
//          * seller block corrected to the actual Hyderabad / Telangana
//            registered address (was Bengaluru/Karnataka placeholder)
//        Everything else stays: Shiva Kumar buyer, "Test Payment"
//        artwork (Rs 130 + Rs 6.50 IGST), Payment Gateway Rs 5.99
//        (incl. tax), Shipping Rs 117.72, Total Rs 260.21.
//
//   02 — same piece sold again after the aggregator reservation.
//        Intra-state (Hyderabad seller + Hyderabad buyer), so CGST+SGST
//        instead of IGST. Delivery Rs 45 (close by, as asked). Post-AD1
//        flip, so no Payment Gateway line.
//
// Run from `backend/`:
//   node --experimental-strip-types scripts/sample-invoices.mjs

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Timestamp } from "firebase-admin/firestore";
import { renderInvoicePdf } from "../apps/api/src/invoice-pdf.ts";

const OUT_DIR = resolve(import.meta.dirname, "..", "..", "docs", "sample-pdfs");

// Correct GalleryZone seller block -- matches the real GSTIN.
const seller = {
  legalName: "GalleryZone Private Limited",
  addressLine1: "H.No 5-117, Ashu Nivas",
  addressLine2: "Annaram, Gummadidala, Sangareddy",
  city: "Hyderabad",
  state: "Telangana",
  pincode: "502313",
  gstin: "36AANCG3346D1ZN",
  stateCode: "TS",
};

// --- Invoice 01: user's real order, correctly addressed + renumbered ---

// Amounts straight off the user's downloaded PDF:
//   artwork pre-GST  130.00  (13 000 paise)
//   artwork IGST       6.50  (   650 paise)
//   payment gateway    5.99  gross incl tax (599 paise = 508 fee + 91 GST)
//   shipping         117.72  (11 772 paise, no GST)
//   ---------------------
//   total            260.21  (26 021 paise)
const convFee01 = 508;    // Rs 5.08 fee (5.99 / 1.18)
const convGst01 = 91;     // Rs 0.91 GST on it (599 - 508)

const order01 = {
  id: "fZSH5H5jc16HmhJOx9p0",
  artworkId: "MwdSXXHKDeoxsEmstmFE",
  customerId: "cus_shiva",
  addressId: "addr_shiva",
  displayPricePaise: 13_650,   // Rs 136.50 (ex 130 + 6.50 GST)
  gstPaise: 650,               // Rs 6.50 on art
  deliveryChargePaise: 11_772, // Rs 117.72
  convenienceFeePaise: convFee01,
  convenienceGstPaise: convGst01,
  totalPaise: 13_650 + 11_772 + convFee01 + convGst01, // 26 021
  status: "paid",
  rateConfigVersionId: "rcv_live",
  artistId: null,
  artistPricePaise: 10_000,    // not shown on the PDF; informational
  createdAt: Timestamp.fromDate(new Date("2026-11-14T10:30:00.000Z")),
};

const invoice01 = {
  number: "GZ/26-27/000001",
  fiscalYear: "FY2026-27",
  seller,
  // soldBy stays undefined -- real invoice showed "(Seller details unavailable)".
  buyer: {
    name: "Shiva Kumar",
    addressLine1: "8-3-237/8/2 yousufguda basti",
    addressLine2: null,
    city: "Hyderabad",
    state: "Telangana",
    pincode: "500045",
    gstin: null,
  },
  orderNumber: "fZSH5H5jc16HmhJOx9p0",
  orderDate: Timestamp.fromDate(new Date("2026-11-14T10:30:00.000Z")),
  payment: {
    transactionId: "pay_PhAaBbCc12345678",
    method: "UPI",
    paidAt: Timestamp.fromDate(new Date("2026-11-14T10:34:00.000Z")),
  },
  // Match invoice date to the actual transaction day (14/11/2026) rather
  // than the stamp-time of two days later; the user asked for one date,
  // the day the money moved.
  // Kept as IGST (inter-state) because that's how the real invoice was
  // stamped. A corrected one issued today would be CGST+SGST since both
  // parties are in Telangana -- the real reason the server marked it
  // inter-state was the Bengaluru/Karnataka placeholder seller block.
  // User asked "keep it as it was", so we preserve the IGST split here.
  taxBreakdown: { kind: "inter_state", igstPaise: 650 },
  lines: [
    {
      description: "Test Payment",
      hsnOrSac: "9701",
      qty: 1,
      unitPricePaise: 13_000,  // Rs 130.00 taxable (pre-GST)
      taxablePaise: 13_000,
      gstRatePercent: 5,
      igstPaise: 650,
    },
    {
      description: "Payment gateway charge",
      hsnOrSac: "997158",
      qty: 1,
      unitPricePaise: convFee01 + convGst01,  // Rs 5.99 incl tax
      taxablePaise: convFee01 + convGst01,
      gstRatePercent: 18,
    },
    {
      description: "Shipping charges",
      hsnOrSac: "996812",
      qty: 1,
      unitPricePaise: 11_772,  // Rs 117.72
      taxablePaise: 11_772,
      gstRatePercent: 0,
    },
  ],
  usesUtgst: false,
  placeOfSupply: { state: "Telangana", numericCode: "36", code: "TS" },
  placeOfDelivery: { state: "Telangana", numericCode: "36", code: "TS" },
  // Invoice date = order date (the day the transaction actually happened).
  issuedAt: Timestamp.fromDate(new Date("2026-11-14T10:35:00.000Z")),
};

const pdf01 = await renderInvoicePdf({
  order: order01,
  invoice: invoice01,
  artworkTitle: "Test Payment",
});
const path01 = resolve(OUT_DIR, "invoice-GZ-26-27-000001.pdf");
writeFileSync(path01, pdf01);
console.log(`Invoice 01 -> ${path01}  (${pdf01.length} bytes)`);

// --- Invoice 02: same piece, intra-state sale, total Rs 4,099 ---------------
//
// Target total Rs 4,099 breaks into:
//   artwork taxable  Rs 3,860.00  (386 000 paise)
//   artwork GST 5 %  Rs   193.00  ( 19 300 paise, split CGST 96.50 + SGST 96.50)
//   shipping (0 %)   Rs    46.00  (  4 600 paise)
//   -------------------------------------------------
//   total            Rs 4,099.00  (409 900 paise)
//
// Pickup + drop lifted verbatim off the aggregator reservation challan
// (dispatchedFrom / consignee). Both parties intra-TS, so CGST+SGST.
const halfCgst02 = 9_650;              // Rs 96.50
const halfSgst02 = 19_300 - halfCgst02; // Rs 96.50

const order02 = {
  id: "ord_alone_girl_02",
  artworkId: "art_alone_girl",
  customerId: "cus_manish_khandarkar",
  addressId: "addr_manish_khandarkar",
  displayPricePaise: 405_300,  // Rs 4,053 (ex-GST 3,860 + 5 % GST 193)
  gstPaise: 19_300,            // Rs 193 on art
  deliveryChargePaise: 4_600,  // Rs 46 -- close by, intra-city
  convenienceFeePaise: 0,      // AD1 flip: no gateway charge on new invoices
  convenienceGstPaise: 0,
  totalPaise: 405_300 + 4_600, // 409 900 = Rs 4,099
  status: "paid",
  rateConfigVersionId: "rcv_live",
  artistId: null,
  artistPricePaise: 300_000,
  // Placeholder: 28 Nov 2026 is the day the aggregator reservation
  // payment is assumed to have been made. Swap to the real
  // reservation-payment timestamp from Firebase once confirmed.
  createdAt: Timestamp.fromDate(new Date("2026-11-28T11:20:00.000Z")),
};

const invoice02 = {
  number: "GZ/26-27/000002",
  fiscalYear: "FY2026-27",
  seller,
  // soldBy = Dispatched From on the reservation's delivery challan.
  soldBy: {
    legalName: "Sai Pawan",
    addressLine1: "A-80 Prakruthi Nivas Annaram",
    addressLine2: "Opp Airforce academy",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "502313",
    stateCode: "TS",
    numericCode: "36",
    pan: null,
    gstin: null,  // Shown as "Unregistered" on the challan.
  },
  // buyer = Consignee / Delivered To on the reservation's delivery challan.
  buyer: {
    name: "Manish Khandarkar",
    addressLine1: "5-117 Ashu Nivas Annaram gummadidala",
    addressLine2: "Sangareddy",
    city: "Hyderabad",
    state: "Telangana",
    pincode: "502313",
    gstin: "36AANCG3346D1ZN",
  },
  orderNumber: "ord_alone_girl_02",
  orderDate: Timestamp.fromDate(new Date("2026-11-28T11:20:00.000Z")),
  payment: {
    transactionId: "pay_QhBbCcDd87654321",
    method: "UPI",
    paidAt: Timestamp.fromDate(new Date("2026-11-28T11:22:00.000Z")),
  },
  taxBreakdown: {
    kind: "intra_state",
    cgstPaise: halfCgst02,
    sgstPaise: halfSgst02,
  },
  lines: [
    {
      description: "The alone girl",
      hsnOrSac: "9701",
      qty: 1,
      unitPricePaise: 386_000,  // Rs 3,860 taxable
      taxablePaise: 386_000,
      gstRatePercent: 5,
      cgstPaise: halfCgst02,
      sgstPaise: halfSgst02,
    },
    {
      description: "Shipping charges (intra-city)",
      hsnOrSac: "996812",
      qty: 1,
      unitPricePaise: 4_600,  // Rs 46
      taxablePaise: 4_600,
      gstRatePercent: 0,
    },
  ],
  usesUtgst: false,
  placeOfSupply: { state: "Telangana", numericCode: "36", code: "TS" },
  placeOfDelivery: { state: "Telangana", numericCode: "36", code: "TS" },
  // Invoice date = reservation-payment date (placeholder 28 Nov 2026).
  issuedAt: Timestamp.fromDate(new Date("2026-11-28T11:25:00.000Z")),
};

const pdf02 = await renderInvoicePdf({
  order: order02,
  invoice: invoice02,
  artworkTitle: "Test Payment",
});
const path02 = resolve(OUT_DIR, "invoice-GZ-26-27-000002.pdf");
writeFileSync(path02, pdf02);
console.log(`Invoice 02 -> ${path02}  (${pdf02.length} bytes)`);
