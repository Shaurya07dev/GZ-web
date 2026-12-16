"use client";

import Link from "next/link";
import { useAuthActions, useAuthState } from "@/lib/use-auth";

// Shared top bar — logged-out shows Sign in / Sign up, logged-in shows
// the user's display name + Sign out. The auth state hook is live, so
// the bar reacts the instant Firebase emits an auth event.
export function SiteHeader() {
  const { user, loading } = useAuthState();
  const { signOut } = useAuthActions();

  return (
    <header
      style={{
        borderBottom: "1px solid var(--border)",
        background: "rgba(11, 9, 8, 0.85)",
        backdropFilter: "blur(8px)",
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      <div
        className="container-wide"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 20px",
        }}
      >
        <Link href="/" style={{ color: "var(--fg)", textDecoration: "none" }}>
          <span
            style={{
              fontSize: 10,
              letterSpacing: "0.3em",
              color: "var(--gold)",
              textTransform: "uppercase",
              marginRight: 10,
            }}
          >
            GalleryZone
          </span>
          <span className="oeuvre-wordmark" style={{ fontSize: 18 }}>
            Oeuvre
          </span>
        </Link>

        <nav style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {loading ? null : user ? (
            <>
              <Link href="/oeuvre" className="btn btn-ghost">
                My collection
              </Link>
              <span className="muted" style={{ fontSize: 13, padding: "0 6px" }}>
                {user.displayName || user.email}
              </span>
              <button className="btn btn-ghost" onClick={() => void signOut()}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link href="/sign-in" className="btn btn-ghost">
                Sign in
              </Link>
              <Link href="/sign-up" className="btn btn-primary">
                Get started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
