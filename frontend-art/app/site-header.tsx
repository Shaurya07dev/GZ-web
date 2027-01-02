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
          {/* Cream badge around the mark so the real brand (black G +
              India map carving + gold Z) renders with its intended
              colours against the .art dark theme. Client 2 Jan 2027:
              "Logo color wrong white G in black BG". */}
          <span className="brand-badge">
            <Image
              src="/brand/gz-logo-mark.png"
              alt="GalleryZone"
              width={42}
              height={28}
              priority
            />
          </span>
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
