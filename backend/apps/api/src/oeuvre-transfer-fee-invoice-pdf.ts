// Oeuvre transfer-fee service-invoice PDF.
//
// Sibling of oeuvre-registration-invoice-pdf.ts — identical layout,
// different snapshot shape + different subject line. Added 2 Jan 2027
// per owner directive: "5% fees and registration fees required
// invoice applicable to both websites".
//
// The registration-fee renderer takes an OeuvreRegistrationInvoiceSnapshot.
// Rather than copy the 200-line draw routine, we adapt the transfer
// invoice into the same shape and delegate. Both snapshots share most
// fields; the artwork line description is what changes.

import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { OeuvreTransferFeeInvoiceSnapshot } from "@galleryzone/db";

const LOGO_PATH = resolve(import.meta.dirname, "..", "assets", "invoice-logo.png");
const LOGO_EXISTS = existsSync(LOGO_PATH);
const SIGNATURE_PATH = resolve(import.meta.dirname, "..", "assets", "invoice-signatory.png");
const SIGNATURE_EXISTS = existsSync(SIGNATURE_PATH);

const PAGE_MARGIN = 36;
const COLOR_TEXT = "#111111";
const COLOR_MUTED = "#555555";
const COLOR_BORDER = "#9a9a9a";
const COLOR_GOLD = "#a06a1d";

function formatPaise(paise: number): string {
  const rupees = paise / 100;
  return rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
const MONEY = (paise: number) => `Rs. ${formatPaise(paise)}`;

export function renderOeuvreTransferFeeInvoicePdf(
  invoice: OeuvreTransferFeeInvoiceSnapshot,
): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: PAGE_MARGIN,
      info: {
        Title: `GalleryZone Tax Invoice ${invoice.number}`,
        Author: invoice.seller.legalName,
        Subject: `Oeuvre transfer fee — ${invoice.artworkTitle}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolvePromise(Buffer.concat(chunks)));
    doc.on("error", rejectPromise);

    drawInvoice(doc, invoice);
    doc.end();
  });
}

function drawInvoice(
  doc: PDFKit.PDFDocument,
  invoice: OeuvreTransferFeeInvoiceSnapshot,
): void {
  const pageLeft = PAGE_MARGIN;
  const pageTop = PAGE_MARGIN;
  const pageWidth = doc.page.width - PAGE_MARGIN * 2;

  if (LOGO_EXISTS) {
    doc.image(LOGO_PATH, pageLeft, pageTop, { height: 32 });
  } else {
    doc.fontSize(18).fillColor(COLOR_GOLD).font("Helvetica-Bold")
      .text("GALLERYZONE", pageLeft, pageTop + 6);
  }
  const rightX = pageLeft + pageWidth - 200;
  doc.fontSize(14).fillColor(COLOR_TEXT).font("Helvetica-Bold")
    .text("TAX INVOICE", rightX, pageTop, { width: 200, align: "right" });
  doc.fontSize(9).fillColor(COLOR_MUTED).font("Helvetica")
    .text(`Invoice No: ${invoice.number}`, rightX, pageTop + 20, { width: 200, align: "right" })
    .text(`Issued: ${formatDate(invoice.issuedAt.toDate())}`, rightX, pageTop + 33, { width: 200, align: "right" });

  let y = pageTop + 70;
  const colWidth = (pageWidth - 20) / 2;

  sectionLabel(doc, "Billed by", pageLeft, y);
  sectionLabel(doc, "Billed to", pageLeft + colWidth + 20, y);
  y += 16;

  addressBlock(doc, [
    invoice.seller.legalName,
    invoice.seller.addressLine1,
    invoice.seller.addressLine2,
    `${invoice.seller.city}, ${invoice.seller.state} ${invoice.seller.pincode}`,
    invoice.seller.gstin ? `GSTIN: ${invoice.seller.gstin}` : null,
    invoice.seller.cin ? `CIN: ${invoice.seller.cin}` : null,
    `State Code: ${invoice.seller.stateCode}`,
  ], pageLeft, y, colWidth);

  addressBlock(doc, [
    invoice.buyer.name,
    invoice.buyer.email,
    invoice.buyer.addressLine1,
    invoice.buyer.addressLine2,
    [invoice.buyer.city, invoice.buyer.state, invoice.buyer.pincode].filter(Boolean).join(", ") || null,
    invoice.buyer.country !== "IN" ? `Country: ${invoice.buyer.country}` : null,
    invoice.buyer.gstin ? `GSTIN: ${invoice.buyer.gstin}` : null,
  ], pageLeft + colWidth + 20, y, colWidth);

  y += 130;
  const headers = [
    { label: "Description", x: pageLeft, width: 280, align: "left" as const },
    { label: "SAC", x: pageLeft + 280, width: 60, align: "left" as const },
    { label: "Qty", x: pageLeft + 340, width: 40, align: "right" as const },
    { label: "Rate", x: pageLeft + 380, width: 70, align: "right" as const },
    { label: "Amount", x: pageLeft + 450, width: pageWidth - 450, align: "right" as const },
  ];
  doc.strokeColor(COLOR_BORDER).lineWidth(0.5).rect(pageLeft, y, pageWidth, 22).stroke();
  doc.fillColor(COLOR_TEXT).font("Helvetica-Bold").fontSize(9);
  for (const h of headers) {
    doc.text(h.label, h.x + 4, y + 7, { width: h.width - 8, align: h.align });
  }
  y += 22;

  doc.strokeColor(COLOR_BORDER).lineWidth(0.5).rect(pageLeft, y, pageWidth, 38).stroke();
  doc.fillColor(COLOR_TEXT).font("Helvetica").fontSize(9);
  doc.text(
    `Oeuvre resale transfer fee — "${invoice.artworkTitle}"`,
    headers[0]!.x + 4,
    y + 6,
    { width: headers[0]!.width - 8 },
  );
  doc.fillColor(COLOR_MUTED).fontSize(7.5).text(
    `Transfer ID: ${invoice.transferId}  ·  Artwork ID: ${invoice.artworkId}`,
    headers[0]!.x + 4,
    y + 22,
    { width: headers[0]!.width - 8 },
  );
  doc.fillColor(COLOR_TEXT).font("Helvetica").fontSize(9);
  doc.text(invoice.sac, headers[1]!.x + 4, y + 13, { width: headers[1]!.width - 8, align: "left" });
  doc.text("1", headers[2]!.x + 4, y + 13, { width: headers[2]!.width - 8, align: "right" });
  doc.text(MONEY(invoice.preTaxPaise), headers[3]!.x + 4, y + 13, { width: headers[3]!.width - 8, align: "right" });
  doc.text(MONEY(invoice.preTaxPaise), headers[4]!.x + 4, y + 13, { width: headers[4]!.width - 8, align: "right" });

  y += 48;
  const totalsLeft = pageLeft + pageWidth - 260;
  const totalsWidth = 260;
  const rows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: "Taxable amount", value: MONEY(invoice.preTaxPaise) },
  ];
  if (invoice.igstPaise > 0) {
    rows.push({ label: "IGST @ 18%", value: MONEY(invoice.igstPaise) });
  } else {
    rows.push({ label: "CGST @ 9%", value: MONEY(invoice.cgstPaise) });
    rows.push({ label: "SGST @ 9%", value: MONEY(invoice.sgstPaise) });
  }
  rows.push({ label: "Total (incl. GST)", value: MONEY(invoice.totalPaise), bold: true });
  for (const row of rows) {
    doc.font(row.bold ? "Helvetica-Bold" : "Helvetica").fontSize(row.bold ? 10 : 9);
    doc.fillColor(row.bold ? COLOR_TEXT : COLOR_MUTED);
    doc.text(row.label, totalsLeft, y, { width: 150, align: "left" });
    doc.fillColor(COLOR_TEXT);
    doc.text(row.value, totalsLeft + 150, y, { width: totalsWidth - 150, align: "right" });
    y += row.bold ? 18 : 14;
  }

  y += 30;
  doc.strokeColor(COLOR_BORDER).lineWidth(0.5).moveTo(pageLeft, y).lineTo(pageLeft + pageWidth, y).stroke();
  y += 10;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLOR_TEXT).text("Payment", pageLeft, y);
  y += 12;
  doc.font("Helvetica").fontSize(8.5).fillColor(COLOR_MUTED);
  doc.text(`Razorpay payment ID: ${invoice.paymentRef ?? "—"}`, pageLeft, y);
  y += 11;
  doc.text(`Amount received: ${MONEY(invoice.totalPaise)} on ${formatDate(invoice.issuedAt.toDate())}`, pageLeft, y);

  const signY = y - 25;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLOR_TEXT)
    .text(`For ${invoice.seller.legalName}`, pageLeft + pageWidth - 200, signY, { width: 200, align: "right" });
  if (SIGNATURE_EXISTS) {
    doc.image(SIGNATURE_PATH, pageLeft + pageWidth - 120, signY + 14, { width: 100 });
  } else {
    doc.moveTo(pageLeft + pageWidth - 160, signY + 35)
      .lineTo(pageLeft + pageWidth, signY + 35)
      .strokeColor(COLOR_BORDER).lineWidth(0.5).stroke();
  }
  doc.font("Helvetica").fontSize(8).fillColor(COLOR_MUTED)
    .text("Authorized Signatory", pageLeft + pageWidth - 200, signY + 52, { width: 200, align: "right" });

  y = doc.page.height - PAGE_MARGIN - 20;
  doc.font("Helvetica-Oblique").fontSize(7.5).fillColor(COLOR_MUTED).text(
    "Whether tax is payable under reverse charge: No. This is a computer-generated invoice and does not require a physical signature.",
    pageLeft,
    y,
    { width: pageWidth },
  );

  if (doc.bufferedPageRange().count > 1) {
    throw new Error(
      `Oeuvre transfer-fee invoice overflowed ${doc.bufferedPageRange().count} pages — layout regression.`,
    );
  }
}

function sectionLabel(doc: PDFKit.PDFDocument, text: string, x: number, y: number): void {
  doc.fillColor(COLOR_GOLD).font("Helvetica-Bold").fontSize(9).text(text, x, y);
}

function addressBlock(
  doc: PDFKit.PDFDocument,
  lines: Array<string | null>,
  x: number,
  y: number,
  width: number,
): void {
  let cursor = y;
  doc.fillColor(COLOR_TEXT).font("Helvetica").fontSize(9);
  for (const line of lines) {
    if (!line) continue;
    doc.text(line, x, cursor, { width, lineBreak: false });
    cursor += 12;
  }
}

function formatDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
