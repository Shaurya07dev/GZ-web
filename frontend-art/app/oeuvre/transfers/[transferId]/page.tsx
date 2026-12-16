"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService } from "@/lib/oeuvre-service";

export default function TransferDetailPage(props: { params: Promise<{ transferId: string }> }) {
  const { transferId } = use(props.params);
  const { ready } = useRequireAuth();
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
        <main className="container-narrow" style={{ paddingTop: 36 }}>
          <p className="muted">Loading…</p>
        </main>
      </>
    );
  }

  if (!transfer) {
    return (
      <>
        <SiteHeader />
        <main className="container-narrow" style={{ paddingTop: 36 }}>
          <p>This transfer isn&rsquo;t on your account.</p>
          <Link href="/oeuvre" className="btn">
            Back to collection
          </Link>
        </main>
      </>
    );
  }

  const isIncoming = transfer.toContact.email != null || transfer.toUserId != null;
  const status = transfer.status;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow" style={{ paddingTop: 36 }}>
        <p className="muted" style={{ marginTop: 0, marginBottom: 8, fontSize: 13 }}>
          <Link href="/oeuvre">← Back to collection</Link>
        </p>
        <h1 className="oeuvre-wordmark">Transfer</h1>
        <p className="muted" style={{ margin: "0 0 28px" }}>
          {transfer.artworkTitle}
        </p>

        <div className="card">
          <StatusBadge status={status} />
          <div className="spacer-16" />
          <dl style={{ margin: 0, display: "grid", gap: 10 }}>
            <Row label="Status" value={capitalize(status)} />
            <Row label="Initiated" value={formatDate(transfer.initiatedAt)} />
            {status === "pending" && (
              <Row label="Expires" value={formatDate(transfer.expiresAt)} />
            )}
            {transfer.decidedAt && (
              <Row label="Decided" value={formatDate(transfer.decidedAt)} />
            )}
            {transfer.reason && (
              <Row label="Reason" value={transfer.reason} />
            )}
            {transfer.toContact.email && (
              <Row label="Recipient" value={transfer.toContact.email} />
            )}
            {transfer.toContact.phone && !transfer.toContact.email && (
              <Row label="Recipient" value={transfer.toContact.phone} />
            )}
          </dl>

          {status === "pending" && isIncoming && (
            <>
              <div className="spacer-24" />
              {showReject ? (
                <>
                  <label className="label" htmlFor="reason">
                    Reject reason
                  </label>
                  <textarea
                    id="reason"
                    className="input"
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Shown to the sender."
                    required
                    minLength={3}
                  />
                  <div className="spacer-16" />
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn"
                      onClick={() => setShowReject(false)}
                      disabled={reject.isPending}
                      style={{ flex: 1 }}
                    >
                      Back
                    </button>
                    <button
                      className="btn"
                      style={{ flex: 1, color: "var(--destructive)", borderColor: "var(--destructive)" }}
                      disabled={reject.isPending || rejectReason.trim().length < 3}
                      onClick={() => reject.mutate()}
                    >
                      {reject.isPending ? "Rejecting…" : "Reject transfer"}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", gap: 8 }}>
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

          {status === "pending" && !isIncoming && (
            <>
              <div className="spacer-24" />
              <button
                className="btn"
                onClick={() => cancel.mutate()}
                disabled={cancel.isPending}
                style={{ color: "var(--destructive)", borderColor: "var(--destructive)" }}
              >
                {cancel.isPending ? "Cancelling…" : "Cancel transfer"}
              </button>
            </>
          )}
        </div>
      </main>
    </>
  );
}

function StatusBadge({ status }: { status: string }) {
  const color =
    status === "accepted"
      ? "var(--success)"
      : status === "pending"
      ? "var(--gold-bright)"
      : status === "rejected" || status === "expired" || status === "cancelled"
      ? "var(--destructive)"
      : "var(--muted)";
  return (
    <span
      style={{
        display: "inline-block",
        padding: "4px 10px",
        borderRadius: 999,
        border: `1px solid ${color}`,
        color,
        fontSize: 11,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
      }}
    >
      {status}
    </span>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
      <dt className="muted" style={{ fontSize: 13 }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 13, textAlign: "right" }}>{value}</dd>
    </div>
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
