"use client";

import Link from "next/link";
import { useAuthActions, useAuthState } from "@/lib/use-auth";

// Sticky header with glassmorphism. Logged-out shows Sign in + Get started;
// logged-in shows the collection link and sign-out. Nothing cute — just the
// user's current state at a glance.
export function SiteHeader() {
  const { user, loading } = useAuthState();
  const { signOut } = useAuthActions();

  return (
    <header className="header">
      <div className="header-inner">
        <Link href={user ? "/oeuvre" : "/"} className="brand">
          <span className="brand-mark">GalleryZone</span>
          <span className="brand-name">Oeuvre</span>
        </Link>

        <nav className="nav-group">
          {loading ? null : user ? (
            <>
              <Link href="/oeuvre" className="btn btn-ghost">
                My collection
              </Link>
              <span className="user-chip">{user.displayName || user.email}</span>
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
