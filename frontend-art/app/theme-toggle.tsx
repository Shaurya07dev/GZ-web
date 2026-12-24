"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";

// Light/dark toggle. Same visual family as .in's SwitchMode (sun icon
// on dark, moon on light; muted-foreground resting color; gold on
// active). Hydration-safe: paints an empty slot of the same size until
// next-themes resolves the stored theme, so no icon-flip flash.
export function ThemeToggle({ className }: { className?: string }) {
  const [mounted, setMounted] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    requestAnimationFrame(() => setMounted(true));
  }, []);

  // Same 40x40 reserved space either way — prevents the header shifting.
  if (!mounted) {
    return <span className={`theme-toggle theme-toggle-placeholder ${className ?? ""}`} />;
  }

  const isDark = resolvedTheme === "dark";
  return (
    <button
      type="button"
      className={`theme-toggle ${className ?? ""}`}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
    >
      {isDark ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}

// Inline SVG — matches lucide-react's Sun/Moon so the two sites' icons
// are visually interchangeable without an extra dep for a 20-line file.
function SunIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}
