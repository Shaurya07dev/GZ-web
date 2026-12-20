"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService, type OeuvreEarnings } from "@/lib/oeuvre-service";

// Oeuvre resale-royalty earnings. Users accumulate 2% on every resale of
// a piece they originally registered (passport.chain[0] = artist in
// Oeuvre's ownership model, per owner feedback 18 Dec 2026). Payout is
// request-then-admin-approve, same shape as the .in artist earnings.
export default function OeuvreEarningsPage() {
  const { ready } = useRequireAuth();
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const earnings = useQuery<OeuvreEarnings>({
    queryKey: ["oeuvre-earnings"],
    queryFn: () => oeuvreService.earnings(),
    enabled: ready,
  });

  const amountRupees = Number.parseFloat(amount.replace(/,/g, "").trim());
  const amountPaise =
    Number.isFinite(amountRupees) && amountRupees > 0
      ? Math.round(amountRupees * 100)
      : 0;

  const request = useMutation({
    mutationFn: () => oeuvreService.requestPayout(amountPaise),
    onSuccess: () => {
      setAmount("");
      setNotice("Payout request submitted. You'll hear back within 2 working days.");
      qc.invalidateQueries({ queryKey: ["oeuvre-earnings"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  if (!ready) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const data = earnings.data;
    if (!data) return;
    if (amountPaise < data.minWithdrawalPaise) {
      setError(
        `Minimum payout is ${formatInr(data.minWithdrawalPaise)}.`,
      );
      return;
    }
    if (amountPaise > data.balancePaise) {
      setError(
        `Requested amount exceeds your available balance of ${formatInr(data.balancePaise)}.`,
      );
      return;
    }
    request.mutate();
  }

  const data = earnings.data;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">
          ← Back to collection
        </Link>

        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Earnings</p>
          <h1 className="wordmark">Artist royalties</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            You earn 2% of the sale price every time a piece you originally
            registered is resold on Oeuvre. Request a payout to your registered
            bank account — admin approval, remitted within 2 working days.
          </p>
        </div>

        {earnings.isLoading && (
          <div className="card"><p className="muted">Loading earnings…</p></div>
        )}

        {earnings.isError && (
          <div className="card">
            <p className="error">{(earnings.error as Error).message}</p>
          </div>
        )}

        {data && (
          <>
            <div className="card" style={{ marginBottom: "var(--sp-5)" }}>
              <p className="eyebrow">Available to withdraw</p>
              <p
                className="wordmark"
                style={{ fontSize: "2.4rem", marginTop: 4, marginBottom: 4 }}
              >
                {formatInr(data.balancePaise)}
              </p>
              <p className="muted" style={{ fontSize: "0.85rem" }}>
                Pending requests already subtracted. Minimum payout{" "}
                {formatInr(data.minWithdrawalPaise)}.
              </p>
            </div>

            {!data.bankAccountOnFile && (
              <div
                className="card"
                style={{
                  borderColor: "var(--gold)",
                  background: "var(--bg-elev-2)",
                  marginBottom: "var(--sp-5)",
                }}
              >
                <p style={{ margin: 0, fontSize: "0.95rem" }}>
                  <strong>Add your bank account first.</strong> We need an
                  account number + IFSC on your profile to send the payout to.
                </p>
                <Link
                  href="/profile"
                  className="btn btn-primary"
                  style={{ marginTop: "var(--sp-3)" }}
                >
                  Open profile
                </Link>
              </div>
            )}

            <div className="card" style={{ marginBottom: "var(--sp-5)" }}>
              <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Request a payout</h2>
              <form onSubmit={submit} style={{ marginTop: "var(--sp-4)" }}>
                <div className="field">
                  <label className="label" htmlFor="payout-amount">
                    Amount (₹)
                  </label>
                  <input
                    id="payout-amount"
                    type="number"
                    min={data.minWithdrawalPaise / 100}
                    max={data.balancePaise / 100}
                    step="1"
                    required
                    className="input"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={request.isPending || !data.canWithdraw}
                    placeholder={`${data.minWithdrawalPaise / 100} or more`}
                  />
                  <p className="hint">
                    Min {formatInr(data.minWithdrawalPaise)} · Max{" "}
                    {formatInr(data.balancePaise)} available right now.
                  </p>
                </div>

                {error && <p className="error">{error}</p>}
                {notice && (
                  <p style={{ color: "var(--success)", fontSize: "0.9rem" }}>
                    {notice}
                  </p>
                )}

                <button
                  type="submit"
                  className="btn btn-primary btn-block btn-lg"
                  disabled={
                    request.isPending ||
                    !data.canWithdraw ||
                    amountPaise < data.minWithdrawalPaise ||
                    amountPaise > data.balancePaise
                  }
                  style={{ marginTop: "var(--sp-3)" }}
                >
                  {request.isPending ? "Requesting…" : "Request payout"}
                </button>
                {!data.canWithdraw && data.bankAccountOnFile && (
                  <p className="hint" style={{ marginTop: "var(--sp-2)" }}>
                    {data.balancePaise < data.minWithdrawalPaise
                      ? `You need at least ${formatInr(data.minWithdrawalPaise)} in your balance to request a payout. Earn more royalties by registering and reselling more pieces.`
                      : "Payout is unavailable right now. Please try again later."}
                  </p>
                )}
              </form>
            </div>

            {data.withdrawals.length > 0 && (
              <div className="card">
                <h2 style={{ margin: 0, fontSize: "1.05rem" }}>History</h2>
                <div style={{ marginTop: "var(--sp-4)" }}>
                  {data.withdrawals.map((w) => (
                    <WithdrawalRow key={w.id} withdrawal={w} />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}

function WithdrawalRow({
  withdrawal,
}: {
  withdrawal: OeuvreEarnings["withdrawals"][number];
}) {
  const color =
    withdrawal.status === "completed"
      ? "var(--success)"
      : withdrawal.status === "rejected"
      ? "var(--destructive)"
      : "var(--gold)";
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "var(--sp-3) 0",
        borderBottom: "1px solid var(--border)",
      }}
    >
      <div>
        <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 500 }}>
          {formatInr(withdrawal.amountPaise)}
        </p>
        <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
          Requested {formatDate(withdrawal.requestedAt)}
          {withdrawal.processedAt
            ? ` · ${withdrawal.status === "completed" ? "Paid" : "Decided"} ${formatDate(withdrawal.processedAt)}`
            : ""}
        </p>
      </div>
      <span
        style={{
          color,
          fontSize: "0.85rem",
          textTransform: "capitalize",
          fontWeight: 500,
        }}
      >
        {withdrawal.status}
      </span>
    </div>
  );
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
