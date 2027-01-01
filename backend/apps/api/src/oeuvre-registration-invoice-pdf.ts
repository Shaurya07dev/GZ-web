// Oeuvre artwork registration-fee service-invoice PDF.
//
// Single A4 page, single service line. Layout is deliberately simpler
// than the marketplace invoice-pdf.ts (which has to accommodate a
// 10-column items table + shipping + PG-fee line). A registration fee
// is just "pay X for registering your piece"; the renderer mirrors
// that — one line, tax split, total, footer with the payment
// reference. No shipping block, no PAN box.
//
// Same font note as invoice-pdf.ts: pdfkit's built-in Helvetica can't
// render ₹, so amounts are prefixed "Rs.".

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import PDFDocument from "pdfkit";
import type { OeuvreRegistrationInvoiceSnapshot } from "@galleryzone/db";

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

export function renderOeuvreRegistrationInvoicePdf(
  invoice: OeuvreRegistrationInvoiceSnapshot,
): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: PAGE_MARGIN,
      info: {
        Title: `GalleryZone Tax Invoice ${invoice.number}`,
        Author: invoice.seller.legalName,
        Subject: `Oeuvre registration fee — ${invoice.artworkTitle}`,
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
  invoice: OeuvreRegistrationInvoiceSnapshot,
): void {
  const pageLeft = PAGE_MARGIN;
  const pageTop = PAGE_MARGIN;
  const pageWidth = doc.page.width - PAGE_MARGIN * 2;

  // ─── Header band ─────────────────────────────────────────────────────
  if (LOGO_EXISTS) {
    doc.image(LOGO_PATH, pageLeft, pageTop, { height: 32 });
  } else {
    doc.fontSize(18).fillColor(COLOR_GOLD).font("Helvetica-Bold")
      .text("GALLERYZONE", pageLeft, pageTop + 6);
  }
  // Right: "TAX INVOICE" label + invoice number + issue date.
  const rightX = pageLeft + pageWidth - 200;
  doc.fontSize(14).fillColor(COLOR_TEXT).font("Helvetica-Bold")
    .text("TAX INVOICE", rightX, pageTop, { width: 200, align: "right" });
  doc.fontSize(9).fillColor(COLOR_MUTED).font("Helvetica")
    .text(`Invoice No: ${invoice.number}`, rightX, pageTop + 20, {
      width: 200,
      align: "right",
    })
    .text(`Issued: ${formatDate(invoice.issuedAt.toDate())}`, rightX, pageTop + 33, {
      width: 200,
      align: "right",
    });

  // ─── Seller + Buyer two-column block ────────────────────────────────
  let y = pageTop + 70;
  const colWidth = (pageWidth - 20) / 2;

  sectionLabel(doc, "Billed by", pageLeft, y);
  sectionLabel(doc, "Billed to", pageLeft + colWidth + 20, y);
  y += 16;

  // Seller
  const sellerY = y;
  addressBlock(
    doc,
    [
      invoice.seller.legalName,
      invoice.seller.addressLine1,
      invoice.seller.addressLine2,
      `${invoice.seller.city}, ${invoice.seller.state} ${invoice.seller.pincode}`,
      invoice.seller.gstin ? `GSTIN: ${invoice.seller.gstin}` : null,
      invoice.seller.cin ? `CIN: ${invoice.seller.cin}` : null,
      `State Code: ${invoice.seller.stateCode}`,
    ],
    pageLeft,
    sellerY,
    colWidth,
  );

  // Buyer — address may be empty for collector-only users; show
  // whatever we have.
  addressBlock(
    doc,
    [
      invoice.buyer.name,
      invoice.buyer.email,
      invoice.buyer.addressLine1,
      invoice.buyer.addressLine2,
      [invoice.buyer.city, invoice.buyer.state, invoice.buyer.pincode]
        .filter(Boolean)
        .join(", ") || null,
      invoice.buyer.country !== "IN" ? `Country: ${invoice.buyer.country}` : null,
      invoice.buyer.gstin ? `GSTIN: ${invoice.buyer.gstin}` : null,
    ],
    pageLeft + colWidth + 20,
    sellerY,
    colWidth,
  );

  // ─── Line-item table ────────────────────────────────────────────────
  // One row. Columns: Description | SAC | Qty | Rate | Amount
  y = sellerY + 130;
  const headers: Array<{ label: string; x: number; width: number; align: "left" | "right" }> = [
    { label: "Description", x: pageLeft, width: 280, align: "left" },
    { label: "SAC", x: pageLeft + 280, width: 60, align: "left" },
    { label: "Qty", x: pageLeft + 340, width: 40, align: "right" },
    { label: "Rate", x: pageLeft + 380, width: 70, align: "right" },
    { label: "Amount", x: pageLeft + 450, width: pageWidth - 450, align: "right" },
  ];

  // Header row
  doc.strokeColor(COLOR_BORDER).lineWidth(0.5).rect(pageLeft, y, pageWidth, 22).stroke();
  doc.fillColor(COLOR_TEXT).font("Helvetica-Bold").fontSize(9);
  for (const h of headers) {
    doc.text(h.label, h.x + 4, y + 7, { width: h.width - 8, align: h.align });
  }

  // Body row
  y += 22;
  doc.strokeColor(COLOR_BORDER).lineWidth(0.5).rect(pageLeft, y, pageWidth, 38).stroke();
  doc.fillColor(COLOR_TEXT).font("Helvetica").fontSize(9);
  doc.text(
    `Oeuvre artwork registration fee — "${invoice.artworkTitle}"`,
    headers[0]!.x + 4,
    y + 6,
    { width: headers[0]!.width - 8 },
  );
  doc.fillColor(COLOR_MUTED).fontSize(7.5).text(
    `Artwork ID: ${invoice.artworkId}`,
    headers[0]!.x + 4,
    y + 22,
    { width: headers[0]!.width - 8 },
  );
  doc.fillColor(COLOR_TEXT).font("Helvetica").fontSize(9);
  doc.text(invoice.sac, headers[1]!.x + 4, y + 13, {
    width: headers[1]!.width - 8,
    align: "left",
  });
  doc.text("1", headers[2]!.x + 4, y + 13, {
    width: headers[2]!.width - 8,
    align: "right",
  });
  doc.text(MONEY(invoice.preTaxPaise), headers[3]!.x + 4, y + 13, {
    width: headers[3]!.width - 8,
    align: "right",
  });
  doc.text(MONEY(invoice.preTaxPaise), headers[4]!.x + 4, y + 13, {
    width: headers[4]!.width - 8,
    align: "right",
  });

  // ─── Totals box ─────────────────────────────────────────────────────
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
    doc.text(row.value, totalsLeft + 150, y, {
      width: totalsWidth - 150,
      align: "right",
    });
    y += row.bold ? 18 : 14;
  }

  // ─── Footer: payment reference + signature + reverse-charge ──────────
  y += 30;
  doc.strokeColor(COLOR_BORDER).lineWidth(0.5)
    .moveTo(pageLeft, y).lineTo(pageLeft + pageWidth, y).stroke();
  y += 10;

  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLOR_TEXT)
    .text("Payment", pageLeft, y);
  y += 12;
  doc.font("Helvetica").fontSize(8.5).fillColor(COLOR_MUTED);
  doc.text(
    `Razorpay payment ID: ${invoice.paymentRef ?? "—"}`,
    pageLeft,
    y,
  );
  y += 11;
  doc.text(
    `Amount received: ${MONEY(invoice.totalPaise)} on ${formatDate(invoice.issuedAt.toDate())}`,
    pageLeft,
    y,
  );

  // Right: signature
  const signY = y - 25;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLOR_TEXT)
    .text(`For ${invoice.seller.legalName}`, pageLeft + pageWidth - 200, signY, {
      width: 200,
      align: "right",
    });
  if (SIGNATURE_EXISTS) {
    doc.image(SIGNATURE_PATH, pageLeft + pageWidth - 120, signY + 14, {
      width: 100,
    });
  } else {
    // Placeholder blank line to keep spacing consistent.
    doc.moveTo(pageLeft + pageWidth - 160, signY + 35)
      .lineTo(pageLeft + pageWidth, signY + 35)
      .strokeColor(COLOR_BORDER).lineWidth(0.5).stroke();
  }
  doc.font("Helvetica").fontSize(8).fillColor(COLOR_MUTED)
    .text("Authorized Signatory", pageLeft + pageWidth - 200, signY + 52, {
      width: 200,
      align: "right",
    });

  // Reverse-charge statement (required on every B2B tax invoice under
  // CGST Rule 46(p)). We never use reverse charge, so state it plainly.
  y = doc.page.height - PAGE_MARGIN - 20;
  doc.font("Helvetica-Oblique").fontSize(7.5).fillColor(COLOR_MUTED)
    .text(
      "Whether tax is payable under reverse charge: No. This is a computer-generated invoice and does not require a physical signature.",
      pageLeft,
      y,
      { width: pageWidth },
    );

  // Single-page enforcement
  if (doc.bufferedPageRange().count > 1) {
    throw new Error(
      `Oeuvre registration invoice overflowed ${doc.bufferedPageRange().count} pages — layout regression.`,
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
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
