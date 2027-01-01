"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "../../site-header";
import { useRequireAuth } from "@/lib/require-auth";
import { oeuvreService, type OeuvreEarnings } from "@/lib/oeuvre-service";

// Oeuvre resale-royalty earnings — read-only view matching the
// simplified .in artist wallet (task #345) and the client directive
// 1 Jan 2027: "Remove minimum withdrawal as we don't have any wallet
// system — all money will be in our bank accounts only, whenever a
// transaction happens within 7 days it's duty of GalleryZone to pay
// them."
//
// No self-serve request form anymore. The artist sees what's owed +
// their bank details + any past payouts. Admin pushes the money via
// /admin/moderation/artist-balances → Oeuvre artist royalty tab.
export default function OeuvreEarningsPage() {
  const { ready } = useRequireAuth();

  const earnings = useQuery<OeuvreEarnings>({
    queryKey: ["oeuvre-earnings"],
    queryFn: () => oeuvreService.earnings(),
    enabled: ready,
  });

  if (!ready) return null;

  const data = earnings.data;

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <Link href="/oeuvre" className="back-link">
          ← Back to collection
        </Link>

        <div className="page-intro">
          <p className="eyebrow">Earnings</p>
          <h1 className="wordmark">Artist royalties</h1>
          <p className="page-intro-sub">
            You earn 2% of the sale price every time a piece you originally
            registered is resold on Oeuvre. GalleryZone transfers what you&rsquo;re
            owed to your registered bank account directly — we aim to pay
            within 7 days of each resale. No request needed.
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
          <div className="stack-cards">
            <div className="card">
              <p className="eyebrow">Owed to you</p>
              <p className="earnings-headline">{formatInr(data.balancePaise)}</p>
              <p className="hint">
                GalleryZone will transfer this to your bank account within 7
                days of each transaction. No minimum — whatever you&rsquo;re
                owed gets paid.
              </p>
            </div>

            {!data.bankAccountOnFile && data.balancePaise > 0 && (
              <div className="card card-nudge">
                <p>
                  <strong>Add your bank account first.</strong> We need an
                  account number + IFSC on your profile to send the payout to.
                </p>
                <Link href="/profile" className="btn btn-primary">
                  Open profile
                </Link>
              </div>
            )}

            {data.withdrawals.length > 0 && (
              <div className="card">
                <h2 className="card-h2">History</h2>
                <div className="mt-4">
                  {data.withdrawals.map((w) => (
                    <WithdrawalRow key={w.id} withdrawal={w} />
                  ))}
                </div>
              </div>
            )}
          </div>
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
  return (
    <div className="history-row">
      <div>
        <p className="history-amount">{formatInr(withdrawal.amountPaise)}</p>
        <p className="history-meta">
          Requested {formatDate(withdrawal.requestedAt)}
          {withdrawal.processedAt
            ? ` · ${withdrawal.status === "completed" ? "Paid" : "Decided"} ${formatDate(withdrawal.processedAt)}`
            : ""}
        </p>
      </div>
      <span className={`history-status history-status--${withdrawal.status}`}>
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
