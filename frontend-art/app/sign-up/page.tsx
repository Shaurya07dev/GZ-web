"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "../site-header";
import { useAuthActions, useAuthState } from "@/lib/use-auth";
import { firebaseAuthErrorMessage } from "@/lib/firebase-errors";

export default function SignUpPage() {
  const router = useRouter();
  const { user, loading } = useAuthState();
  const { signUpEmail, signInGoogle } = useAuthActions();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && user) router.replace("/oeuvre");
  }, [user, loading, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError("Pick a longer password — at least 8 characters.");
      return;
    }
    if (displayName.trim().length < 2) {
      setError("Enter a display name — it shows on your pieces' public passports.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await signUpEmail(email.trim(), password, displayName.trim());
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
        <h1 className="oeuvre-wordmark">Create an account</h1>
        <p className="muted" style={{ margin: "0 0 32px" }}>
          Oeuvre is free. Already on galleryzone.in? Your account works here too
          — just sign in.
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
            <label className="label" htmlFor="displayName">
              Display name
            </label>
            <input
              id="displayName"
              type="text"
              autoComplete="name"
              required
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={pending}
              placeholder="e.g. Shivangi Rao"
            />
            <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Shown on your pieces&rsquo; public passports. You can edit it later.
            </p>
            <div className="spacer-16" />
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
              autoComplete="new-password"
              required
              minLength={8}
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={pending}
              placeholder="At least 8 characters"
            />
            {error && <p className="error">{error}</p>}
            <div className="spacer-24" />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={pending}
              style={{ width: "100%" }}
            >
              {pending ? "Creating account…" : "Create account"}
            </button>
          </form>
        </div>

        <p className="muted" style={{ textAlign: "center", marginTop: 20, fontSize: 14 }}>
          Already have one? <Link href="/sign-in">Sign in</Link>
        </p>
      </main>
    </>
  );
}
