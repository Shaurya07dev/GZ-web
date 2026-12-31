"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useAuthActions, useAuthState } from "@/lib/use-auth";
import { ThemeToggle } from "./theme-toggle";

// Sticky header with glassmorphism. Logo is the GalleryZone mark + a
// serif "Oeuvre" wordmark so the two products visibly belong to the
// same house. Logged-out shows Sign in + Get started; logged-in shows
// a dropdown-free user chip + sign out. Mobile hides the chip so the
// brand + primary action stay side-by-side.
export function SiteHeader() {
  const { user, loading } = useAuthState();
  const { signOut } = useAuthActions();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="header">
      <div className="header-inner">
        <Link href={user ? "/oeuvre" : "/"} className="brand">
          <Image
            src="/brand/gz-logo-mark.png"
            alt="GalleryZone"
            // Source PNG is 3777×2536 (aspect 1.489:1) — a horizontal
            // wordmark lockup, NOT a square icon. Forcing 28×28 the way
            // this component did until 26 Dec 2026 squashed the
            // letterforms, which the client flagged as "logo looks
            // squeezed". 42×28 holds the true aspect; the CSS
            // intrinsic-size takes it from there.
            width={42}
            height={28}
            priority
          />
          <span className="brand-name">Oeuvre</span>
        </Link>

        <nav className="nav-group">
          <ThemeToggle />
          {loading ? null : user ? (
            <>
              <Link href="/oeuvre" className="btn btn-ghost nav-primary">
                My collection
              </Link>
              <div className="user-menu">
                <button
                  className="btn btn-ghost user-trigger"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-expanded={menuOpen}
                >
                  <span className="user-initial">{(user.displayName || user.email || "?").charAt(0).toUpperCase()}</span>
                </button>
                {menuOpen && (
                  <>
                    <div className="user-menu-backdrop" onClick={() => setMenuOpen(false)} />
                    <div className="user-menu-sheet" role="menu">
                      <p className="user-menu-id">{user.displayName || user.email}</p>
                      <p className="user-menu-sub">{user.email}</p>
                      <div className="user-menu-sep" />
                      <Link href="/oeuvre" className="user-menu-item" onClick={() => setMenuOpen(false)}>
                        My collection
                      </Link>
                      <Link href="/oeuvre/coa-nfc" className="user-menu-item" onClick={() => setMenuOpen(false)}>
                        COA &amp; NFC
                      </Link>
                      <Link href="/oeuvre/earnings" className="user-menu-item" onClick={() => setMenuOpen(false)}>
                        Earnings &amp; payouts
                      </Link>
                      <Link href="/profile" className="user-menu-item" onClick={() => setMenuOpen(false)}>
                        Profile &amp; bank
                      </Link>
                      <div className="user-menu-sep" />
                      <button
                        className="user-menu-item user-menu-item-danger"
                        onClick={() => {
                          setMenuOpen(false);
                          void signOut();
                        }}
                      >
                        Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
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
