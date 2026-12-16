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
      <main className="container-narrow" style={{ paddingTop: 48 }}>
        <h1 className="oeuvre-wordmark">Forgot password</h1>
        <p className="muted" style={{ margin: "0 0 32px" }}>
          Enter your email. We&rsquo;ll send a reset link if an account exists.
        </p>

        <div className="card">
          {sent ? (
            <>
              <p style={{ margin: 0 }}>
                Check your inbox at <strong>{email}</strong>.
              </p>
              <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
                The link is valid for 1 hour. Don&rsquo;t see it? Check spam, or
                try again in a few minutes.
              </p>
              <div className="spacer-16" />
              <Link href="/sign-in" className="btn" style={{ width: "100%" }}>
                Back to sign in
              </Link>
            </>
          ) : (
            <form onSubmit={submit}>
              <label className="label" htmlFor="email">
                Email
              </label>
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
              {error && <p className="error">{error}</p>}
              <div className="spacer-24" />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={pending}
                style={{ width: "100%" }}
              >
                {pending ? "Sending…" : "Send reset link"}
              </button>
            </form>
          )}
        </div>

        <p style={{ textAlign: "center", marginTop: 20, fontSize: 14 }}>
          <Link href="/sign-in">Back to sign in</Link>
        </p>
      </main>
    </>
  );
}
