"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Phone, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel, FieldError } from "@/components/ui/field";
import { authService } from "@/services/authService";
import { useCurrentUser } from "@/hooks/useCurrentUser";

/**
 * Drop-in Profile → Phone verification card.
 *
 * Shows one of three states based on the signed-in user:
 *   - no phone on file          → "Add a verified phone" input
 *   - phone on file, unverified → "Verify now" affordance (this is the
 *                                 state new accounts land in when the
 *                                 WhatsApp send during signup was deferred)
 *   - phone on file, verified   → compact "✓ Verified" badge
 *
 * Reuses the same /phone-otp/send and /phone-otp/verify endpoints the
 * onboarding wizard uses, so one WhatsApp template + one rate limit
 * cover both flows. Lets testers re-run the OTP against their own
 * account without having to create a fresh one every time.
 */
export function VerifyPhoneSection() {
  const { data: user, refetch } = useCurrentUser();
  const qc = useQueryClient();
  const [stage, setStage] = useState<"idle" | "sending" | "await-code" | "verifying">("idle");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!user) return null;

  const existingPhone = user.phone?.trim() ?? "";
  const isVerified = user.phoneVerified;

  // Verified + has a phone → compact badge, no action needed.
  if (isVerified && existingPhone) {
    return (
      <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
        <div>
          <p className="text-sm font-medium text-foreground">
            Phone verified
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            +91 {existingPhone.replace(/^\+?91/, "")} is confirmed. Choose
            whether updates come to it on WhatsApp in your notification settings.
          </p>
        </div>
      </div>
    );
  }

  async function handleSendOtp() {
    const typed = (existingPhone || phone).replace(/\D/g, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(typed)) {
      setError("Enter your 10-digit Indian mobile number.");
      return;
    }
    setError(null);
    setInfo(null);
    setStage("sending");
    try {
      const response = await authService.sendPhoneOtp({ phone: typed });
      if (response.accepted) {
        setPhone(typed);
        setStage("await-code");
        toast.success("Code sent on WhatsApp");
        return;
      }
      // Deferred — WhatsApp couldn't deliver this one. Tell the user
      // without blocking them.
      setStage("idle");
      setInfo(response.reason);
      toast.info(response.reason, { duration: 7_000 });
    } catch (e) {
      setStage("idle");
      setError(e instanceof Error ? e.message : "Couldn't send the code.");
    }
  }

  async function handleVerify() {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from WhatsApp.");
      return;
    }
    setError(null);
    setStage("verifying");
    try {
      await authService.verifyPhoneOtp({ phone, code });
      toast.success("Phone verified");
      // Pull the updated /me (phoneVerified → true) so the card flips to
      // the verified badge without a page reload.
      await qc.invalidateQueries({ queryKey: ["current-user"] });
      await refetch();
      setCode("");
      setStage("idle");
    } catch (e) {
      setStage("await-code");
      setError(e instanceof Error ? e.message : "That code didn't work.");
    }
  }

  const busy = stage === "sending" || stage === "verifying";

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-5">
      <div className="flex items-start gap-3">
        <Phone className="mt-0.5 size-5 shrink-0 text-amber-700" />
        <div>
          <p className="text-sm font-semibold text-foreground">
            {existingPhone ? "Verify your phone number" : "Add a verified phone number"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {existingPhone
              ? "Your number isn't confirmed yet. Once it is, your order and account updates also come on WhatsApp. You can switch that off in your notification settings."
              : "Confirm your number and your order and account updates also come on WhatsApp. You can switch that off in your notification settings."}
          </p>
        </div>
      </div>

      {stage !== "await-code" && (
        <div className="flex flex-col gap-3">
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="verify-phone">Mobile number</FieldLabel>
            <div className="flex items-center gap-2">
              <span className="rounded border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
                +91
              </span>
              <Input
                id="verify-phone"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="98765 43210"
                value={(existingPhone || phone).replace(/\D/g, "").slice(-10)}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                className="h-10 flex-1"
                disabled={busy}
              />
            </div>
            {error && <FieldError errors={[{ message: error }]} />}
            {info && (
              <p className="mt-1 text-xs text-amber-700">{info}</p>
            )}
          </Field>
          <div className="flex justify-end">
            <Button onClick={handleSendOtp} disabled={busy}>
              {stage === "sending" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ShieldCheck className="size-4" />
              )}
              {existingPhone ? "Send OTP on WhatsApp" : "Send OTP"}
            </Button>
          </div>
        </div>
      )}

      {stage === "await-code" && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">
            We sent a 6-digit code to +91 {phone} on WhatsApp. Enter it below.
          </p>
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="verify-code">6-digit code</FieldLabel>
            <Input
              id="verify-code"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-11 text-center text-lg tracking-widest"
              placeholder="••••••"
              disabled={busy}
            />
            {error && <FieldError errors={[{ message: error }]} />}
          </Field>
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={busy}
              className="text-xs text-muted-foreground underline-offset-4 hover:underline disabled:opacity-50"
            >
              Didn’t get it? Resend
            </button>
            <Button onClick={handleVerify} disabled={busy || code.length !== 6}>
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ShieldCheck className="size-4" />
              )}
              Verify
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
