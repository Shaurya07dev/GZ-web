"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { API_URL } from "@/lib/api";
import { currentIdToken } from "@/lib/firebase";

type ChallanLeg = "inbound" | "outbound" | "return";

interface DownloadDeliveryChallanButtonProps {
  holdingId: string;
  /** Which movement this challan documents. Defaults to the inbound
   *  artist -> aggregator leg, which is what "the reservation challan"
   *  typically means. */
  leg?: ChallanLeg;
  label?: string;
  disabled?: boolean;
  disabledReason?: string;
}

/**
 * Downloads /v1/holdings/{id}/delivery-challan.pdf?leg=... with the
 * Firebase ID token attached. Mirrors DownloadInvoiceButton: picks up
 * Content-Disposition for the filename, named server-error cases, and
 * refuses a non-PDF response.
 */
export function DownloadDeliveryChallanButton({
  holdingId,
  leg = "inbound",
  label = "Download delivery challan",
  disabled,
  disabledReason,
}: DownloadDeliveryChallanButtonProps) {
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    setLoading(true);
    try {
      const token = await currentIdToken();
      if (!token) {
        toast.error(
          "Please sign in again to download this challan. Your session may have expired.",
        );
        return;
      }
      const res = await fetch(
        `${API_URL}/v1/holdings/${encodeURIComponent(holdingId)}/delivery-challan.pdf?leg=${leg}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { title?: string; code?: string }
          | null;
        if (res.status === 401) {
          throw new Error("Your session has ended. Sign in again, then try the download.");
        }
        if (res.status === 404 && body?.code === "challan_not_stamped") {
          throw new Error(
            "The challan hasn't been stamped yet — this leg's shipment has not booked. Retry once the courier is assigned.",
          );
        }
        if (res.status === 404) {
          throw new Error("This holding could not be found. Refresh the page and try again.");
        }
        if (res.status >= 500) {
          throw new Error(
            "GalleryZone could not generate the challan right now. Try again in a minute, or email support@galleryzone.in.",
          );
        }
        throw new Error(body?.title ?? `Download failed (${res.status})`);
      }
      const filename =
        parseFilename(res.headers.get("Content-Disposition")) ??
        `delivery-challan-${holdingId}.pdf`;
      const blob = await res.blob();
      if (blob.type && !blob.type.includes("pdf")) {
        throw new Error(
          "The challan file came back malformed. Try again — if it keeps happening, email support@galleryzone.in.",
        );
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || loading}
      title={disabled ? disabledReason : undefined}
      className="inline-flex items-center gap-2 rounded-md border border-gold/60 px-3 py-1.5 text-xs font-medium text-gold-bright transition-colors hover:border-gold hover:bg-gold/10 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {loading ? (
        <Loader2 className="size-3.5 animate-spin" strokeWidth={2} />
      ) : (
        <Download className="size-3.5" strokeWidth={2} />
      )}
      {label}
    </button>
  );
}

function parseFilename(header: string | null): string | null {
  if (!header) return null;
  const match = /filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i.exec(header);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
