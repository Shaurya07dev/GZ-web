"use client";

import { use } from "react";
import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { AdminOrderActions } from "@/features/admin/commerce/order-actions";
import { AdminPageHeader } from "@/features/admin/admin-page-header";
import { AdminStatusBadge } from "@/features/admin/admin-status-badge";
import { ShipmentTracker } from "@/components/shared/shipment-tracker";
import {
  useAdminOrder,
  useAdminAddress,
  useAdminSettlementByOrder,
  useAdminUser,
} from "@/hooks/useAdminCommerce";
import { useArtwork } from "@/hooks/useArtwork";
import { Lock } from "lucide-react";
import { DownloadInvoiceButton } from "@/components/shared/download-invoice-button";
import { formatINR, humanize } from "@/lib/utils";
import type { OrderStatus } from "@/types/order";

/** Statuses at or after `paid` — the invoice is stamped when payment
 *  captures, so the PDF is only downloadable from `paid` onwards.
 *  `cancelled` is included because a cancellation AFTER payment still
 *  leaves the invoice valid for records (refund is a separate credit
 *  note). `pending` is not — no invoice exists yet. */
const INVOICE_AVAILABLE_FROM: readonly OrderStatus[] = [
  "paid",
  "confirmed",
  "packed",
  "transit",
  "delivered",
  "cancelled",
];

const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Order placed",
  paid: "Payment received",
  confirmed: "Confirmed",
  packed: "Packed for dispatch",
  transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

// Keyed inner body so navigating from /admin/orders/A to /admin/orders/B
// fully re-mounts the component — same reason the artist / aggregator
// detail pages do this. Next.js app router reuses the layout + page
// shell across param changes, which can surface cached data from the
// previous order while the new fetch is in flight. Keyed inner
// component => full unmount => fresh React state + a clean Loader until
// the new data arrives. Client-reported 15 Dec 2026: "clicking any
// order opens the same Test Payment" — likely the stale-cache flash.
export default function AdminOrderDetailPage(
  props: PageProps<"/admin/orders/[orderId]">,
) {
  const { orderId } = use(props.params);
  return <AdminOrderDetailBody key={orderId} orderId={orderId} />;
}

function AdminOrderDetailBody({ orderId }: { orderId: string }) {
  const { data: order, isLoading } = useAdminOrder(orderId);
  const { data: artwork } = useArtwork(order?.artworkId ?? "");
  const { data: address } = useAdminAddress(order?.addressId ?? "");
  const { data: settlement } = useAdminSettlementByOrder(orderId);
  // Look up the REAL buyer by the order's customerId, not the signed-in
  // admin. Previous call to useCustomerProfile() returned whoever was
  // signed in, so every order page showed the admin's own profile as the
  // buyer (client-reported 16 Nov 2026).
  const { data: buyer } = useAdminUser(order?.customerId);

  if (isLoading) return null;
  if (!order) notFound();

  // GST is already inside `amount`; use the authoritative server total.
  const total = order.total;
  const history = [...order.statusHistory].sort(
    (a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime(),
  );

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={artwork?.title ?? "Order"}
        description={`Order ${order.id}`}
        backHref="/admin/orders"
        backLabel="Back to orders"
      />

      {order.nfc &&
        !order.nfc.locked &&
        !order.nfc.gateOverridden &&
        (order.status === "paid" || order.status === "confirmed" || order.status === "packed") && (
          <div
            id="order-nfc-warning"
            role="alert"
            className="flex flex-col gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 size-4 shrink-0 text-red-400" />
              <p className="text-sm text-red-200">
                <span className="font-medium text-red-300">The NFC tag on this piece is not locked.</span>{" "}
                {order.nfc.linked ? "It was written but never locked." : "No tag has been linked yet."} It can&apos;t be dispatched
                until the artist locks it in the app, or you allow it on the artwork&apos;s page.
              </p>
            </div>
            <Link
              href={`/admin/artworks/${order.artworkId}`}
              className="shrink-0 text-sm font-medium text-red-200 underline-offset-2 hover:underline"
            >
              Open the artwork
            </Link>
          </div>
        )}

      {/* grid-cols-1 below lg isn't decorative — see app/admin/page.tsx's
          identical comment: an implicit grid track sizes to its widest
          child's min-content instead of shrinking, overflowing the page. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="flex items-start gap-4">
              <div className="relative size-20 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
                {artwork?.images[0] ? (
                  <Image
                    src={artwork.images[0].thumbnailUrl}
                    alt=""
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-semibold text-foreground">
                    {artwork?.title ?? order.artworkId}
                  </h2>
                  <AdminStatusBadge status={order.status} size="sm" />
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {artwork?.artistName ?? "Unknown artist"}
                </p>
                {artwork ? (
                  <Link
                    href={`/admin/artworks/${artwork.id}`}
                    className="mt-2 inline-block text-sm text-gold-bright transition-colors hover:text-gold"
                  >
                    Open artwork record
                  </Link>
                ) : null}
              </div>
            </div>
          </section>

          {/* Shipping — admin needs the same visibility the buyer has so
              they can look up pickup status when supporting a ticket.
              Added 16 Nov 2026 after client flagged the admin console
              had zero shipping signal. */}
          {(order.shiprocketStage ||
            order.courierPending ||
            order.bookingFailed ||
            order.fulfilmentException ||
            order.status === "transit" ||
            order.status === "packed") && (
            <section className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-foreground">
                  Shipment
                </h2>
                {order.estimatedDeliveryDays != null && order.shiprocketTrackedAt ? (
                  <span className="text-xs text-muted-foreground">
                    Expected by{" "}
                    <span className="text-foreground">
                      {formatEtaDate(
                        order.shiprocketTrackedAt,
                        order.estimatedDeliveryDays,
                      )}
                    </span>
                  </span>
                ) : null}
              </div>
              <div className="mt-3">
                <ShipmentTracker
                  stage={order.shiprocketStage ?? null}
                  trackingId={order.trackingId}
                  carrier={order.carrier}
                />
              </div>
              <div className="mt-3 space-y-1 text-sm">
                {order.bookingFailed ? (
                  <p className="text-destructive">Booking failed. Retry it, or book a courier yourself and enter the AWB.</p>
                ) : order.courierPending ? (
                  <p className="text-muted-foreground">Courier not assigned yet.</p>
                ) : null}
                {order.fulfilmentException ? (
                  <p className="text-destructive">Courier exception: {humanize(order.fulfilmentException)}</p>
                ) : null}
                {order.shiprocketLabelUrl ? (
                  <a href={order.shiprocketLabelUrl} target="_blank" rel="noreferrer" className="text-gold-bright underline underline-offset-2">
                    Print label
                  </a>
                ) : null}
              </div>
            </section>
          )}

          <section className="rounded-xl border border-border bg-card">
            <div className="border-b border-border px-5 py-4">
              <h2 className="font-display text-base font-semibold text-foreground">
                Fulfilment
              </h2>
            </div>
            <ol className="px-5 py-4">
              {history.map((event, index) => {
                const isLast = index === history.length - 1;
                return (
                  <li
                    key={`${event.status}-${event.changedAt}`}
                    className="relative flex gap-4 pb-5 last:pb-0"
                  >
                    {!isLast ? (
                      <span
                        aria-hidden
                        className="absolute top-3 left-[5px] h-full w-px bg-border"
                      />
                    ) : null}
                    <span
                      aria-hidden
                      className={`relative mt-1.5 size-2.5 shrink-0 rounded-full ${
                        isLast ? "bg-gold-bright" : "bg-border"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">
                        {STATUS_LABEL[event.status]}
                      </p>
                      <time
                        dateTime={event.changedAt}
                        className="text-xs text-muted-foreground"
                      >
                        {new Date(event.changedAt).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-display text-base font-semibold text-foreground">
              Payment
            </h2>
            <dl className="mt-3 space-y-2 border-t border-border pt-3">
              <Line label="Artwork" value={formatINR(order.amount)} />
              <Line
                label="of which GST"
                value={formatINR(order.gstAmount)}
                muted
              />
              <Line label="Delivery" value={formatINR(order.deliveryCharge)} />
              <div className="flex items-baseline justify-between border-t border-border pt-2">
                <dt className="text-sm font-medium text-foreground">Total</dt>
                <dd className="font-display text-lg font-semibold tabular-nums text-foreground">
                  {formatINR(total)}
                </dd>
              </div>
            </dl>
            {/* Tax invoice is stamped at payment capture, so the PDF
             *  is only available once the order has reached `paid` or
             *  later. For pending orders we show why it's missing. */}
            {INVOICE_AVAILABLE_FROM.includes(order.status) ? (
              <div className="mt-4">
                <DownloadInvoiceButton orderId={order.id} />
              </div>
            ) : (
              <p className="mt-4 text-xs text-muted-foreground">
                Tax invoice becomes downloadable after payment captures.
              </p>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-display text-base font-semibold text-foreground">
              Buyer
            </h2>
            {buyer ? (
              <>
                <p className="mt-2 text-sm text-foreground">{buyer.name}</p>
                <p className="text-xs text-muted-foreground">{buyer.email}</p>
              </>
            ) : null}
            {address ? (
              <address className="mt-3 border-t border-border pt-3 text-sm leading-relaxed not-italic text-muted-foreground">
                {address.line1}
                {address.line2 ? <>, {address.line2}</> : null}
                <br />
                {address.city}, {address.state} {address.pincode}
              </address>
            ) : null}
          </section>

          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-display text-base font-semibold text-foreground">
              Settlement
            </h2>
            {settlement ? (
              <>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Status</span>
                  <AdminStatusBadge status={settlement.status} size="sm" />
                </div>
                <dl className="mt-3 space-y-2 border-t border-border pt-3">
                  <Line
                    label="Artist"
                    value={formatINR(settlement.artistAmount)}
                  />
                  <Line
                    label="Aggregator"
                    value={formatINR(settlement.aggregatorCommission)}
                  />
                  <Line
                    label="Platform"
                    value={formatINR(settlement.platformRevenue)}
                  />
                </dl>
              </>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                No settlement recorded for this order yet.
              </p>
            )}
          </section>

          <AdminOrderActions order={order} />
        </div>
      </div>
    </div>
  );
}

function Line({
  label,
  value,
  muted = false,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between">
      <dt
        className={`text-${muted ? "xs" : "sm"} ${muted ? "text-muted-foreground/70 pl-3" : "text-muted-foreground"}`}
      >
        {label}
      </dt>
      <dd
        className={`text-${muted ? "xs" : "sm"} tabular-nums ${muted ? "text-muted-foreground/70" : "text-foreground"}`}
      >
        {value}
      </dd>
    </div>
  );
}

/** "Mon, 24 Nov" — ETA from Shiprocket's day-count estimate. */
function formatEtaDate(trackedAt: string, estimatedDays: number): string {
  const booked = new Date(trackedAt);
  if (Number.isNaN(booked.getTime())) return "";
  const eta = new Date(booked.getTime() + estimatedDays * 24 * 60 * 60 * 1000);
  return eta.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}
