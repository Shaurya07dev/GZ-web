"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Truck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSetUserPickupVerifiedMutation } from "@/hooks/useAdminUsers";
import type { AdminUser } from "@/types/admin";

// Shiprocket's OTP verification is a dashboard-only flow (no public API),
// so admin triggers verification on Shiprocket's side and then clicks
// "Mark verified" here to update our own state. Appears only on
// artist / aggregator detail pages — customers have no pickup address.
//
// Three display states:
//   1. Never registered — we haven't tried addpickup yet. Shown as a
//      grey "Not yet registered" line; no action.
//   2. Registered, unverified — stamped by registerUserPickupLocation()
//      but no admin confirmation of the Shiprocket OTP yet. Amber
//      warning; "Mark verified" button active. This is the state that
//      WILL cause PICKUP EXCEPTION on the next shipment attempt if
//      ignored.
//   3. Verified — green check; "Mark unverified" available (for cases
//      where the pickup address changed on Shiprocket and needs
//      re-verification).
export function PickupVerificationCard({ user }: { user: AdminUser }) {
  // Hooks MUST come before any early return — rules-of-hooks. The
  // early-return for customer/admin happens below, after every hook
  // has been called in the same order every render.
  const mutation = useSetUserPickupVerifiedMutation();
  const [pending, setPending] = useState(false);

  // Hide entirely for customers — no pickup address concept applies.
  if (user.role === "customer" || user.role === "admin") return null;

  const registered = user.shiprocketPickupRegisteredAt ?? null;
  const verified = user.shiprocketPickupVerifiedAt ?? null;

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="flex items-center gap-2 font-display text-base font-semibold text-foreground">
          <Truck className="size-4 text-muted-foreground" aria-hidden />
          Shiprocket pickup
        </h2>
        <p className="text-xs text-muted-foreground">
          OTP verification happens on Shiprocket&rsquo;s dashboard.
        </p>
      </div>

      {!registered && (
        <p className="text-sm text-muted-foreground">
          No pickup address registered with Shiprocket yet. One is created
          automatically when this user&rsquo;s first shipment books.
        </p>
      )}

      {registered && !verified && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-400/40 bg-amber-500/5 p-3.5">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-medium text-amber-400">
              <AlertTriangle className="size-4" aria-hidden />
              Registered but NOT verified
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Registered {new Date(registered).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.
              Until Shiprocket&rsquo;s OTP verification is done on their
              dashboard, every pickup attempt will land in PICKUP EXCEPTION.
              Visit Shiprocket &rarr; Settings &rarr; Pickup Addresses &rarr;
              Edit &rarr; Send OTP, confirm with the SPOC, then come back
              and click here.
            </p>
          </div>
          <Button
            variant="default"
            size="sm"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                await mutation.mutateAsync({ userId: user.id, verified: true });
                toast.success("Pickup marked verified");
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Couldn't mark verified");
              } finally {
                setPending(false);
              }
            }}
          >
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
            Mark verified
          </Button>
        </div>
      )}

      {registered && verified && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-emerald-400/40 bg-emerald-500/5 p-3.5">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-400">
              <CheckCircle2 className="size-4" aria-hidden />
              Verified
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Verified on {new Date(verified).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.
              Pickup attempts will route to this user&rsquo;s registered warehouse.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                await mutation.mutateAsync({ userId: user.id, verified: false });
                toast.info("Marked unverified — re-verify after fixing the pickup address on Shiprocket");
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Couldn't mark unverified");
              } finally {
                setPending(false);
              }
            }}
          >
            Mark unverified
          </Button>
        </div>
      )}
    </section>
  );
}
