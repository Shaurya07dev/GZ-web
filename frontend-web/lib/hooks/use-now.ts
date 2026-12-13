"use client";

import { useSyncExternalStore } from "react";

// Shared wall clock for render-time comparisons ("is this still pinned?",
// "x days left"). Reading Date.now() directly during render is impure: the
// server and the browser compute different values (hydration mismatch) and
// every re-render can flip the result. One module-level interval serves
// every subscriber, so a grid of cards costs a single timer.
//
// During SSR and hydration this returns null (the server snapshot), then the
// real time right after hydration. Callers treat null as "time not known
// yet" and render the time-independent fallback.

const TICK_MS = 60_000;

let current: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (timer === undefined) {
    timer = setInterval(() => {
      current = Date.now();
      listeners.forEach((l) => l());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
      // Next subscriber starts from a fresh reading, not a stale one.
      current = null;
    }
  };
}

function getSnapshot() {
  // Stable between calls until the next tick, as useSyncExternalStore requires.
  if (current === null) current = Date.now();
  return current;
}

function getServerSnapshot() {
  return null;
}

/** Current time in ms (refreshed every minute), or null during SSR/hydration. */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
