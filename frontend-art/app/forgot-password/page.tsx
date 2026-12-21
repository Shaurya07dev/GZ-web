"use client";

import Link from "next/link";
import { useState } from "react";
import { SiteHeader } from "../site-header";
import { useAuthActions } from "@/lib/use-auth";
import { firebaseAuthErrorMessage } from "@/lib/firebase-errors";

export default function ForgotPasswordPage() {
  const { forgotPassword } = useAuthActions();
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(firebaseAuthErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow">
        <div className="page-intro">
          <p className="eyebrow">Account</p>
          <h1 className="wordmark">Reset your password</h1>
          <p className="page-intro-sub">
            We&rsquo;ll send a reset link if an account exists at that email.
          </p>
        </div>

        <div className="card">
          {sent ? (
            <>
              <h3 className="card-h2">Check your inbox</h3>
              <p className="muted">
                A reset link is on its way to <strong className="accent">{email}</strong>.
                It&rsquo;s valid for one hour. Not seeing it? Check your spam folder.
              </p>
              <div className="sp-24" />
              <Link href="/sign-in" className="btn btn-block">
                Back to sign in
              </Link>
            </>
          ) : (
            <form onSubmit={submit}>
              <div className="field">
                <label className="label" htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={pending}
                />
              </div>
              {error && <p className="error">{error}</p>}
              <button
                type="submit"
                className="btn btn-primary btn-block mt-4"
                disabled={pending}
              >
                {pending ? "Sending…" : "Send reset link"}
              </button>
            </form>
          )}
        </div>

        <p className="auth-footer">
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      </main>
    </>
  );
}
