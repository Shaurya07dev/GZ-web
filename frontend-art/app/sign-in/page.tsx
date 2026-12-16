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
      <main className="container-narrow">
        <div style={{ marginBottom: "var(--sp-6)" }}>
          <p className="eyebrow" style={{ marginBottom: 8 }}>Welcome back</p>
          <h1 className="wordmark">Sign in</h1>
          <p className="muted" style={{ marginTop: 6 }}>
            Your GalleryZone account works here too.
          </p>
        </div>

        <div className="card">
          <button className="btn btn-block" onClick={google} disabled={pending}>
            Continue with Google
          </button>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              margin: "var(--sp-5) 0",
              color: "var(--muted)",
              fontSize: "0.78rem",
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
            or
            <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
          </div>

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

            <div className="field">
              <label className="label" htmlFor="password">Password</label>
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
            </div>

            {error && <p className="error">{error}</p>}

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={pending}
              style={{ marginTop: "var(--sp-4)" }}
            >
              {pending ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: "var(--sp-5)",
            fontSize: "0.9rem",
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
