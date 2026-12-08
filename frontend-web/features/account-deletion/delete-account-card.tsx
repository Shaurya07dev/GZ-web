"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useCancelAccountDeletionMutation,
  useMyAccountDeletion,
  useRequestAccountDeletionMutation,
} from "@/hooks/useAccountDeletion";

// A self-contained "Delete my account" block for the per-role Settings
// pages. Shows the current request state and lets the user either file
// a new one or cancel a pending one. Dropped into:
//   /account/settings     (customer)
//   /dashboard/settings   (artist)
//   /aggregator/settings  (aggregator)

const CONFIRM_TEXT = "DELETE";

export function DeleteAccountCard() {
  const { data, isPending } = useMyAccountDeletion();
  const status = data?.status ?? "none";
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const request = useRequestAccountDeletionMutation();
  const cancel = useCancelAccountDeletionMutation();

  function openDialog() {
    setReason("");
    setConfirm("");
    setOpen(true);
  }

  function handleSubmit() {
    if (confirm.trim().toUpperCase() !== CONFIRM_TEXT) {
      toast.error(`Type ${CONFIRM_TEXT} to confirm`);
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Tell us why in a line or two");
      return;
    }
    request.mutate(reason.trim(), {
      onSuccess: () => {
        toast.success("Request received", {
          description: "An admin will review it. You'll receive an email once your account is removed.",
        });
        setOpen(false);
      },
      onError: (error) => toast.error(error.message || "Could not file your request"),
    });
  }

  function handleCancel() {
    cancel.mutate(undefined, {
      onSuccess: () => toast.success("Deletion request cancelled"),
      onError: (error) => toast.error(error.message || "Could not cancel your request"),
    });
  }

  return (
    <div className="max-w-lg">
      <h2 className="font-display text-xl font-semibold text-foreground">Delete my account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Permanently remove your account. Your transaction records are retained for 8 years as required by Indian tax
        and consumer-protection law, but personal details (name, email, phone) are scrubbed.
      </p>

      <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/5 p-4">
        {isPending ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Checking status…
          </div>
        ) : status === "pending" ? (
          <>
            <p className="text-sm text-foreground">
              <AlertTriangle className="mb-0.5 mr-1.5 inline size-4 text-amber-400" />
              Your request is pending admin review.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              You&rsquo;ll receive an email as soon as the account is removed. You can cancel it until then.
            </p>
            <div className="mt-3">
              <Button variant="outline" size="sm" onClick={handleCancel} disabled={cancel.isPending}>
                {cancel.isPending ? "Cancelling…" : "Cancel request"}
              </Button>
            </div>
          </>
        ) : status === "approved" ? (
          <p className="text-sm text-muted-foreground">Your account has already been deleted.</p>
        ) : (
          <>
            <p className="text-sm text-foreground">
              This cannot be undone once an admin approves the request.
            </p>
            <div className="mt-3">
              <Button variant="destructive" size="sm" onClick={openDialog}>
                Delete my account
              </Button>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (request.isPending) return;
          setOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-red-400" />
              Delete my account
            </DialogTitle>
            <DialogDescription>
              An admin will review this request. Once approved, your name, email and phone are scrubbed and you
              won&rsquo;t be able to sign in again.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="deletion-reason">Why are you leaving?</Label>
              <Textarea
                id="deletion-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Help us improve — a line or two is enough."
                rows={4}
                maxLength={1000}
                disabled={request.isPending}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="deletion-confirm">
                Type <strong>{CONFIRM_TEXT}</strong> to confirm
              </Label>
              <Input
                id="deletion-confirm"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={CONFIRM_TEXT}
                disabled={request.isPending}
                autoComplete="off"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={request.isPending}>
              Keep my account
            </Button>
            <Button variant="destructive" onClick={handleSubmit} disabled={request.isPending}>
              {request.isPending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Submitting…
                </>
              ) : (
                "Send deletion request"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
