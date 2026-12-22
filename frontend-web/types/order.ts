export type OrderStatus =
  | "pending"
  | "paid"
  | "confirmed"
  | "packed"
  | "transit"
  | "delivered"
  | "cancelled";

export interface OrderStatusEvent {
  status: OrderStatus;
  changedAt: string; // ISO date
}

export interface Order {
  id: string;
  artworkId: string;
  addressId: string;
  /** Buyer's uid — present on admin reads. */
  customerId?: string;
  /** The artwork's customerPrice at time of purchase. **GST is already
   *  inside this figure** — see [gstAmount]. Adding gstAmount to
   *  deliveryCharge would double-count the tax, which is the invoice
   *  bug the client flagged 22 Dec 2026 (artist "The devine ocean"
   *  showed total ₹305.92 against Shiprocket's correct ₹299 docket). */
  amount: number;
  /** The GST portion ALREADY inside [amount] — informational only, shown
   *  on the invoice line "of which ₹X is GST". NEVER add to total. */
  gstAmount: number;
  deliveryCharge: number;
  /** Customer convenience fee, and the 18% service GST on it. Both 0 today. */
  convenienceFee: number;
  convenienceGst: number;
  /** The authoritative total the customer actually paid, straight from
   *  the server's `totalPaise` (= what Razorpay captured). Use this
   *  everywhere a total is shown rather than hand-summing amount +
   *  gstAmount + deliveryCharge — the GST would be double-counted. */
  total: number;
  status: OrderStatus;
  createdAt: string; // ISO date
  /** Snapshot of what was bought, joined by the API. Null if the artwork was removed. */
  artwork?: { title: string; artistName: string; artistId: string; thumbnailUrl: string; productCode: string } | null;
  statusHistory: OrderStatusEvent[];
  /** Admin reads only: the piece's NFC tag. A dispatch is refused while it is not locked (unless overridden) once the gate is on. */
  nfc?: { linked: boolean; locked: boolean; gateOverridden: boolean };
  // Payment reference from the gateway. Simulated for now (see
  // features/checkout/payment-simulation.tsx) — the shape is the gateway's
  // own record of the capture, whichever provider captured it.
  payment?: {
    provider: "razorpay";
    paymentId: string;
    method: string;
    simulated: boolean;
  } | null;
  /** ShipRocket's live stage for the final-mile leg (warehouse / aggregator
   *  → customer). Null until a shipment has been booked. The old `status`
   *  field above remains the source of truth for everything upstream of
   *  shipping; this is purely the tracker. */
  shiprocketStage?: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  trackingId?: string | null;
  carrier?: string | null;
  /** Shiprocket's ETA in days from the time of booking. Null when the
   *  courier didn't commit to one. Used to render "Expected to arrive by
   *  Nov 23" on the customer order detail. */
  estimatedDeliveryDays?: number | null;
  /** When the shipment was booked — pair with estimatedDeliveryDays to
   *  compute the ETA date on the customer UI. */
  shiprocketTrackedAt?: string | null;
  /** The courier booking, on artist and admin reads. The label carries the
   *  artist's address, so a buyer's read never has it. */
  shiprocketOrderId?: number | null;
  shiprocketLabelUrl?: string | null;
  /** "2026-12-15 12:41:22" (IST), as the courier sends it. */
  pickupScheduledDate?: string | null;
  /** "2026-12-19". */
  estimatedDeliveryDate?: string | null;
  /** ShipRocket has the order but no courier is coming yet. */
  courierPending?: boolean;
  /** Retries won't fix it: an admin retries or enters an AWB. */
  bookingFailed?: boolean;
  fulfilmentException?: "ndr" | "rto" | "rto_delivered" | "lost" | "damaged" | "pickup_failed" | "delayed" | null;
}
