"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "../site-header";
import { useAuthActions, useAuthState } from "@/lib/use-auth";
import { firebaseAuthErrorMessage } from "@/lib/firebase-errors";

export default function SignInPage() {
  const router = useRouter();
  const { user, loading } = useAuthState();
  const { signInEmail, signInGoogle } = useAuthActions();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Already signed in? Skip the form and send them straight to the dashboard.
  useEffect(() => {
    if (!loading && user) router.replace("/oeuvre");
  }, [user, loading, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await signInEmail(email.trim(), password);
      router.replace("/oeuvre");
    } catch (err) {
      setError(firebaseAuthErrorMessage(err));
      setPending(false);
    }
  }

  async function google() {
    setPending(true);
    setError(null);
    try {
      await signInGoogle();
      router.replace("/oeuvre");
    } catch (err) {
      setError(firebaseAuthErrorMessage(err));
      setPending(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="container-narrow" style={{ paddingTop: 48 }}>
        <h1 className="oeuvre-wordmark">Sign in</h1>
        <p className="muted" style={{ margin: "0 0 32px" }}>
          Welcome back. Use your galleryzone.in account or your Oeuvre email.
        </p>

        <div className="card">
          <button
            className="btn"
            onClick={google}
            disabled={pending}
            style={{ width: "100%" }}
          >
            Continue with Google
          </button>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              margin: "20px 0",
              color: "var(--muted)",
              fontSize: 12,
            }}
          >
            <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
            or
            <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
          </div>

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
            <div className="spacer-16" />
            <label className="label" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
              {pending ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: 20,
            fontSize: 14,
          }}
        >
          <Link href="/forgot-password">Forgot password?</Link>
          <span className="muted">
            New here? <Link href="/sign-up">Create an account</Link>
          </span>
        </div>
      </main>
    </>
  );
}
