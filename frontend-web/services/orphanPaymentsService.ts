import { http } from "@/lib/api";

// Admin inbox for Razorpay captures that landed after the order was
// already cancelled (buyer closed the sheet fast and /abandon raced the
// webhook). Backend: orphan-payments.controller.ts.

export type OrphanPaymentStatus = "new" | "refunded" | "reinstated" | "ignored";

export const ORPHAN_PAYMENT_STATUSES: OrphanPaymentStatus[] = ["new", "refunded", "reinstated", "ignored"];

export interface OrphanPayment {
  id: string;
  orderId: string;
  customerId: string | null;
  artworkId: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  method: string | null;
  status: OrphanPaymentStatus;
  adminNote: string | null;
  detectedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export const orphanPaymentsService = {
  list: () => http.get<{ rows: OrphanPayment[] }>("/v1/admin/orphan-payments"),
  setStatus: (id: string, status: OrphanPaymentStatus, adminNote?: string | null) =>
    http.patch<{ id: string; status: OrphanPaymentStatus }>(
      `/v1/admin/orphan-payments/${encodeURIComponent(id)}`,
      { status, adminNote: adminNote ?? null },
    ),
};
