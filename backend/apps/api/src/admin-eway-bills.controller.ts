// Admin console for e-way bills. Reads from the ewayBillEvents audit
// collection (every API attempt — success + failure), filterable by
// date, status and subject. Also exposes cancel + extend endpoints
// that the admin UI invokes on an issued bill.
//
// Routes:
//   GET  /v1/admin/eway-bills                       → list attempts, newest first
//   POST /v1/admin/eway-bills/:ewbNo/cancel
//   POST /v1/admin/eway-bills/:ewbNo/extend
//   POST /v1/admin/eway-bills/holdings/:id/retry    → generate EWB for a holding
//                                                     that never got one (demo
//                                                     mode at time of booking,
//                                                     NIC outage, etc.)

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  Collections,
  type AggregatorHoldingDoc,
  type Db,
  type EwayBillEventDoc,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import { formatNicDate, maybeGenerateForHolding } from "./eway-bill/eway-bill-orchestrator.ts";
import { pushEwayBillToShiprocket } from "./shiprocket.ts";

const cancelSchema = z
  .object({
    // NIC codes: 1 = Duplicate, 2 = Order cancelled, 3 = Data entry
    // mistake, 4 = Others (requires remarks). Admin picks from the UI.
    reasonCode: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    remarks: z.string().trim().min(3).max(100),
  })
  .strict();
type CancelBody = z.infer<typeof cancelSchema>;

const retryHoldingSchema = z
  .object({
    // Which leg to retry. Defaults to "inbound" (the artist → aggregator
    // direction) since that's where most EWB gaps surface.
    leg: z.enum(["inbound", "return"]).optional(),
  })
  .strict();
type RetryHoldingBody = z.infer<typeof retryHoldingSchema>;

const extendSchema = z
  .object({
    // NIC reason codes for extend (values 1–6 typical; admin chooses).
    reasonCode: z.number().int().min(1).max(10),
    remarks: z.string().trim().min(3).max(100),
    remainingDistanceKm: z.number().int().positive().max(10_000),
    consignmentStatus: z.union([z.literal("1"), z.literal("2")]),
    from: z.object({
      place: z.string().trim().min(1).max(50),
      pincode: z.number().int().min(100_000).max(999_999),
      stateCode: z.string().trim().length(2),
    }),
  })
  .strict();
type ExtendBody = z.infer<typeof extendSchema>;

export interface EwayBillEventView {
  id: string;
  endpoint: string;
  action: EwayBillEventDoc["action"];
  subject: EwayBillEventDoc["subject"];
  requestAt: string;
  initiatedBy: string | null;
  httpStatus: number;
  statusCd: string | null;
  ewbNo: string | null;
  generatedAt: string | null;
  validUntil: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  responseSnippet: string;
}

@Controller("v1/admin/eway-bills")
export class AdminEwayBillsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ewayBill: EwayBillService,
  ) {}

  /** Every attempt, newest first. Capped at 200 to keep the admin
   *  page snappy — the audit log can grow unbounded over time. */
  @Roles("admin")
  @Get()
  async list(): Promise<{
    enabled: boolean;
    disabledReason: string | null;
    events: EwayBillEventView[];
  }> {
    const snap = await this.db
      .collection(Collections.ewayBillEvents)
      .orderBy("requestAt", "desc")
      .limit(200)
      .get();
    const events: EwayBillEventView[] = snap.docs.map((d) => {
      const data = d.data() as EwayBillEventDoc;
      return {
        id: d.id,
        endpoint: data.endpoint,
        action: data.action,
        subject: data.subject,
        requestAt: data.requestAt.toDate().toISOString(),
        initiatedBy: data.initiatedBy,
        httpStatus: data.httpStatus,
        statusCd: data.statusCd,
        ewbNo: data.ewbNo,
        generatedAt: data.generatedAt,
        validUntil: data.validUntil,
        errorCode: data.errorCode,
        errorMessage: data.errorMessage,
        responseSnippet: data.responseSnippet,
      };
    });
    return {
      enabled: this.ewayBill.enabled,
      disabledReason: this.ewayBill.disabledReason,
      events,
    };
  }

  // Generate an EWB for a holding that was shipped without one — common
  // causes: White Books (Masters India / NIC GSP) was in demo mode at
  // time of booking; NIC was down; declared value was below the ₹50k
  // threshold at booking but has since been updated. The challan
  // snapshot froze the party blocks at stamp time, so the generated
  // EWB matches what the physical challan prints.
  //
  // Idempotent: if the challan already has an EWB number, returns it
  // without re-firing (NIC bills duplicate generates). Also pushes the
  // ewbNo to Shiprocket so the printed label picks it up — if the
  // Shiprocket push fails the EWB is still stamped on the challan
  // (that's the legally-required document; Shiprocket's label view
  // catching up is nice-to-have).
  @Roles("admin")
  @HttpCode(200)
  @Post("holdings/:id/retry")
  async retryHolding(
    @Req() req: AuthenticatedRequest,
    @Param("id") holdingId: string,
    @Body(new ZodValidationPipe(retryHoldingSchema)) body: RetryHoldingBody,
  ): Promise<{ ewbNo: string | null; alreadyStamped: boolean; shiprocketUpdated: boolean }> {
    if (!this.ewayBill.enabled) {
      throw new BadRequestException({
        type: "about:blank",
        title: this.ewayBill.disabledReason ?? "E-way bill integration is disabled",
        status: 400,
        code: "ewb_disabled",
      });
    }

    const leg: "inbound" | "return" = body.leg ?? "inbound";
    const snap = await this.db
      .collection(Collections.aggregatorHoldings)
      .doc(holdingId)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No holding ${holdingId}`, status: 404, code: "not_found" });
    }
    const holding = snap.data() as AggregatorHoldingDoc;
    const challan = leg === "inbound" ? holding.deliveryChallan : holding.returnDeliveryChallan;
    if (!challan) {
      throw new BadRequestException({
        type: "about:blank",
        title: `Holding ${holdingId} has no ${leg} delivery challan — book the shipment first`,
        status: 400,
        code: "no_challan",
      });
    }
    // Already stamped: return the existing bill untouched. Lets the
    // admin "retry" button be a no-op when they double-click, and lets
    // other reconcile scripts re-run safely.
    if (challan.ewayBill.number) {
      return { ewbNo: challan.ewayBill.number, alreadyStamped: true, shiprocketUpdated: false };
    }

    const consignorPincode = Number(challan.consignor.pincode) || 0;
    const consigneePincode = Number(challan.consignee.pincode) || 0;
    const consignorStateCode = challan.consignor.stateCode ?? "";
    const consigneeStateCode = challan.consignee.stateCode ?? "";
    if (!consignorStateCode || !consigneeStateCode) {
      throw new BadRequestException({
        type: "about:blank",
        title: "Challan parties missing a resolvable state code — fix the artist/aggregator pickup state before retrying",
        status: 400,
        code: "missing_state_code",
      });
    }

    // Value for the EWB. Use the first item's provisional value (the
    // display price at booking time), falling back to the holding's
    // displayPricePaise if the item's value is missing.
    const totalValuePaise =
      challan.items[0]?.provisionalValuePaise ?? holding.displayPricePaise ?? 0;

    const ewbNo = await maybeGenerateForHolding({
      db: this.db,
      service: this.ewayBill,
      holdingId,
      leg,
      input: {
        subject: leg === "inbound" ? { kind: "holding_inbound", holdingId } : { kind: "holding_return", holdingId },
        docType: "CHL",
        docNo: challan.number,
        docDate: formatNicDate(challan.challanDate.toDate()),
        totalValuePaise,
        from: {
          gstin: challan.consignor.gstin ?? "",
          tradeName: challan.consignor.legalName,
          addressLine1: challan.consignor.addressLine1,
          addressLine2: challan.consignor.addressLine2,
          place: challan.consignor.city,
          pincode: consignorPincode,
          stateCode: consignorStateCode,
        },
        to: {
          gstin: challan.consignee.gstin ?? "",
          tradeName: challan.consignee.legalName,
          addressLine1: challan.consignee.addressLine1,
          addressLine2: challan.consignee.addressLine2,
          place: challan.consignee.city,
          pincode: consigneePincode,
          stateCode: consigneeStateCode,
        },
        transportDistanceKm: 100,
        item: {
          description: challan.items[0]?.title ?? "Artwork",
          hsnCode: challan.items[0]?.hsn ?? "9701",
          gstRatePercent: 12,
        },
        initiatedBy: req.authUser.uid,
      },
    });

    let shiprocketUpdated = false;
    if (ewbNo) {
      // Push to Shiprocket's internal order so the printed label picks
      // up the EWB. Failure is logged and non-fatal — the DC already
      // has the EWB stamped, which is the legally binding paperwork.
      shiprocketUpdated = await pushEwayBillToShiprocket({
        orderReference: `holding-${holdingId}`,
        ewayBillNo: ewbNo,
      }).catch(() => false);
    }

    return { ewbNo, alreadyStamped: false, shiprocketUpdated };
  }

  @Roles("admin")
  @Post(":ewbNo/cancel")
  async cancel(
    @Req() req: AuthenticatedRequest,
    @Param("ewbNo") ewbNo: string,
    @Body(new ZodValidationPipe(cancelSchema)) body: CancelBody,
  ): Promise<{ ok: true }> {
    await this.ewayBill.cancel({
      ewbNo,
      reasonCode: body.reasonCode,
      remarks: body.remarks,
      initiatedBy: req.authUser.uid,
    });
    return { ok: true };
  }

  @Roles("admin")
  @Post(":ewbNo/extend")
  async extend(
    @Req() req: AuthenticatedRequest,
    @Param("ewbNo") ewbNo: string,
    @Body(new ZodValidationPipe(extendSchema)) body: ExtendBody,
  ): Promise<{
    ewbNo: string;
    generatedAt: string;
    validUntil: string;
  }> {
    return this.ewayBill.extendValidity({
      ewbNo,
      reasonCode: body.reasonCode,
      remarks: body.remarks,
      remainingDistanceKm: body.remainingDistanceKm,
      consignmentStatus: body.consignmentStatus,
      from: body.from,
      initiatedBy: req.authUser.uid,
    });
  }
}
