"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { useAuthState } from "@/lib/use-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

export default function TransferDetailPage(props: { params: Promise<{ transferId: string }> }) {
  const { transferId } = use(props.params);
  const { ready } = useRequireAuth();
  const { user } = useAuthState();
  const router = useRouter();
  const qc = useQueryClient();
  const [rejectReason, setRejectReason] = useState("");
  const [showReject, setShowReject] = useState(false);

  const transfersQ = useQuery({
    queryKey: ["oeuvre-transfers"],
    queryFn: () => oeuvreService.listTransfers(),
    enabled: ready,
  });

  const accept = useMutation({
    mutationFn: () => oeuvreService.acceptTransfer(transferId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      qc.invalidateQueries({ queryKey: ["oeuvre-artworks"] });
      router.push("/oeuvre");
    },
  });

  const reject = useMutation({
    mutationFn: () => oeuvreService.rejectTransfer(transferId, rejectReason.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      router.push("/oeuvre");
    },
  });

  const cancel = useMutation({
    mutationFn: () => oeuvreService.cancelTransfer(transferId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oeuvre-transfers"] });
      router.push("/oeuvre");
    },
  });

  if (!ready) return null;

  const transfer = transfersQ.data?.transfers.find((t) => t.id === transferId);

  if (transfersQ.isPending) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow">
          <p className="muted">Loading…</p>
        </main>
      </>
    );
  }

  if (!transfer) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow">
          <div className="empty">
            <h3 className="wordmark">Transfer not found</h3>
            <p>This transfer isn&rsquo;t on your account, or the link is stale.</p>
            <Link href="/oeuvre" className="btn btn-primary">Back to collection</Link>
          </div>
        </main>
      </>
    );
  }

  // The authoritative "which side am I" check: compare uids against
  // the transfer's from/to. `toContact.email` is always set for email-
  // initiated transfers regardless of direction, so the pre-18 Dec check
  // on that was wrong — a sender sees their own invite copy.
  const myUid = user?.uid ?? null;
  const isSender = myUid != null && transfer.fromUserId === myUid;
  const isRecipient = myUid != null && transfer.toUserId === myUid;
  const status = transfer.status;
  const feeUnpaid = transfer.feeStatus === "unpaid";

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">← Back to collection</Link>
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Transfer</p>
          <h1 className="wordmark">{transfer.artworkTitle}</h1>
        </div>

        <div className="card">
          <StatusBadge status={status} />

          <dl style={{ margin: "var(--sp-4) 0 0", display: "grid", gap: "var(--sp-3)" }}>
            <Row label="Initiated" value={formatDateTime(transfer.initiatedAt)} />
            {status === "pending" && <Row label="Expires" value={formatDateTime(transfer.expiresAt)} />}
            {transfer.decidedAt && <Row label="Decided" value={formatDateTime(transfer.decidedAt)} />}
            {transfer.reason && <Row label="Reason" value={transfer.reason} />}
            {transfer.toContact.email && <Row label="Recipient" value={transfer.toContact.email} />}
            {!transfer.toContact.email && transfer.toContact.phone && (
              <Row label="Recipient" value={transfer.toContact.phone} />
            )}
            {transfer.givingPricePaise > 0 && (
              <>
                <Row label="Price" value={formatInr(transfer.givingPricePaise)} />
                <Row
                  label={`Transfer fee (${transfer.feeStatus === "paid" ? "paid" : "unpaid"})`}
                  value={formatInr(transfer.feeAmountPaise)}
                />
              </>
            )}
          </dl>

          {status === "pending" && isSender && feeUnpaid && (
            <>
              <div className="rule" />
              <p className="muted" style={{ fontSize: "0.9rem", marginTop: 0 }}>
                The recipient can&rsquo;t accept this transfer until you pay the 5% fee.
              </p>
              <Link
                href={`/oeuvre/transfers/${encodeURIComponent(transferId)}/pay-fee`}
                className="btn btn-primary btn-block"
                style={{ marginTop: "var(--sp-3)" }}
              >
                Pay {formatInr(transfer.feeAmountPaise)} fee
              </Link>
            </>
          )}

          {status === "pending" && isRecipient && feeUnpaid && (
            <>
              <div className="rule" />
              <p className="muted" style={{ fontSize: "0.9rem", marginTop: 0 }}>
                Waiting for the sender to pay the 5% transfer fee. You&rsquo;ll be
                able to accept as soon as they do.
              </p>
            </>
          )}

          {status === "pending" && isRecipient && !feeUnpaid && (
            <>
              <div className="rule" />
              {showReject ? (
                <>
                  <div className="field">
                    <label className="label" htmlFor="reason">Why are you rejecting?</label>
                    <textarea
                      id="reason"
                      className="textarea"
                      rows={3}
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Shown to the sender."
                      required
                      minLength={3}
                    />
                  </div>
                  <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                    <button
                      className="btn"
                      onClick={() => setShowReject(false)}
                      disabled={reject.isPending}
                      style={{ flex: 1 }}
                    >
                      Back
                    </button>
                    <button
                      className="btn btn-destructive"
                      style={{ flex: 1 }}
                      disabled={reject.isPending || rejectReason.trim().length < 3}
                      onClick={() => reject.mutate()}
                    >
                      {reject.isPending ? "Rejecting…" : "Reject transfer"}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                  <button
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={() => setShowReject(true)}
                    disabled={accept.isPending}
                  >
                    Reject
                  </button>
                  <button
                    className="btn btn-primary"
                    style={{ flex: 2 }}
                    disabled={accept.isPending}
                    onClick={() => accept.mutate()}
                  >
                    {accept.isPending ? "Accepting…" : "Accept transfer"}
                  </button>
                </div>
              )}
              {(accept.isError || reject.isError) && (
                <p className="error">
                  {(accept.error ?? reject.error) instanceof Error
                    ? (accept.error ?? reject.error)!.message
                    : "Something went wrong"}
                </p>
              )}
            </>
          )}

          {status === "pending" && isSender && (
            <>
              <div className="rule" />
              {transfer.feeStatus === "paid" ? (
                <>
                  <p className="muted" style={{ fontSize: "0.9rem", marginTop: 0 }}>
                    The 5% fee has been paid, so you can no longer cancel this transfer.
                    Wait for the recipient to accept or reject — or email
                    support@galleryzone.in if you need a refund.
                  </p>
                </>
              ) : (
                <button
                  className="btn btn-destructive btn-block"
                  onClick={() => cancel.mutate()}
                  disabled={cancel.isPending}
                >
                  {cancel.isPending ? "Cancelling…" : "Cancel this transfer"}
                </button>
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
}

function StatusBadge({ status }: { status: string }) {
  const className =
    status === "accepted"
      ? "badge badge-success"
      : status === "pending"
      ? "badge badge-gold"
      : "badge badge-destructive";
  return <span className={className}>{status}</span>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
      <dt className="muted text-sm">{label}</dt>
      <dd style={{ margin: 0, fontSize: "0.88rem", textAlign: "right" }}>{value}</dd>
    </div>
  );
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
