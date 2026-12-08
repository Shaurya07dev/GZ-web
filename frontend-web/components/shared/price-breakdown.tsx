import { cn, formatINR } from "@/lib/utils";

// The one price breakdown, used by both checkout steps and the receipt on a
// past order. GST is ALREADY part of `displayPrice` — shown as a sub-note so
// the buyer can see the tax component, never added to the total.
//
// Payment-processing fee and its 18% service GST are combined into ONE row
// (client flag 13 Nov 2026: splitting them made the sheet feel noisy and
// the row sum confused people). The sub-note shows the "incl 18% GST" so the
// invoice math is still auditable.

export interface PriceBreakdownProps {
  /** The artwork's listed price, GST included. */
  displayPrice: number;
  /** The GST portion of `displayPrice`. Informational only. */
  gstIncluded: number;
  /** Null on the pre-address public preview — the row renders "Shown
   *  at checkout" instead of a misleading rupee amount. Audit 1.2. */
  deliveryCharge: number | null;
  convenienceFee?: number;
  /** 18% service GST on the convenience fee — merged into the fee line. */
  convenienceGst?: number;
  platformFee?: number;
  /** The artwork GST rate in force, as a fraction. Comes from the API quote. */
  gstRate?: number;
  /** "Total" while deciding, "Total paid" on a completed order. */
  totalLabel?: string;
  className?: string;
}

export function PriceBreakdown({
  displayPrice,
  gstIncluded,
  deliveryCharge,
  convenienceFee = 0,
  convenienceGst = 0,
  platformFee = 0,
  gstRate,
  totalLabel = "Total",
  className,
}: PriceBreakdownProps) {
  const paymentProcessing = convenienceFee + convenienceGst;
  // Null deliveryCharge (pre-address preview) contributes nothing to
  // the total — the real amount appears once the buyer picks an
  // address on the checkout review step.
  const delivery = deliveryCharge ?? 0;
  const total = displayPrice + delivery + paymentProcessing + platformFee;

  return (
    <dl
      className={cn(
        "flex flex-col rounded-xl border border-border bg-card px-5 py-4 text-sm",
        className,
      )}
    >
      <Row
        label="Artwork"
        amount={displayPrice}
        subLabel={
          gstRate === undefined
            ? "Price includes GST"
            : `Price includes ${+(gstRate * 100).toFixed(0)}% GST — ${formatINR(gstIncluded)}`
        }
      />

      {deliveryCharge === null ? (
        <PendingRow label="Delivery" note="Shown at checkout" />
      ) : (
        <Row label="Delivery" amount={deliveryCharge} />
      )}

      {platformFee > 0 ? (
        <Row label="Platform fee" amount={platformFee} />
      ) : null}

      {/* Marketplace flipped to absorbing the Razorpay fee (8 Dec 2026),
          so paymentProcessing is 0 for direct customer orders. Hide the
          row entirely rather than render "Payment processing: Free",
          which reads like a lingering fee the buyer still has to think
          about. Aggregator-channel order flows still carry a nonzero
          value where it renders normally. */}
      {paymentProcessing > 0 ? (
        <Row
          label="Payment processing"
          amount={paymentProcessing}
          subLabel={convenienceGst > 0 ? "Includes 18% GST" : undefined}
        />
      ) : null}

      <div className="mt-3 h-px bg-border" aria-hidden="true" />
      <Row label={totalLabel} amount={total} emphasized />
    </dl>
  );
}

/** A row whose amount isn't known yet — shows the field label + a
 *  grey hint on the right instead of a rupee value. Used for the
 *  pre-address delivery preview. */
function PendingRow({ label, note }: { label: string; note: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="text-foreground/90">{label}</dt>
      <dd className="shrink-0 text-xs italic text-muted-foreground">{note}</dd>
    </div>
  );
}

function Row({
  label,
  amount,
  subLabel,
  freeWhenZero,
  emphasized,
}: {
  label: string;
  amount: number;
  subLabel?: string;
  freeWhenZero?: boolean;
  emphasized?: boolean;
}) {
  const free = freeWhenZero && amount === 0;
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4",
        emphasized ? "pt-3" : "py-2",
      )}
    >
      <div className="flex min-w-0 flex-col">
        <dt
          className={cn(
            emphasized
              ? "font-display text-base font-medium text-foreground"
              : "text-foreground/90",
          )}
        >
          {label}
        </dt>
        {subLabel ? (
          <span className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {subLabel}
          </span>
        ) : null}
      </div>
      <dd
        className={cn(
          "shrink-0 tabular-nums",
          free && "font-medium text-emerald-500",
          emphasized
            ? "font-display text-xl font-semibold text-gold-bright"
            : "text-foreground",
        )}
      >
        {free ? "Free" : formatINR(amount)}
      </dd>
    </div>
  );
}
