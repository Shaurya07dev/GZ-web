"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useState, type ReactNode } from "react";

// React Query — same defaults as frontend-web (no retry on 4xx, 30s
// stale time, refetch on window focus off so admin drill-downs don't
// thrash the API when switching tabs).
//
// next-themes config MIRRORS .in's `app/layout.tsx` verbatim:
// `attribute="class"` so `.dark` flips at the html root, `defaultTheme="dark"`
// so first paint on Oeuvre feels like the reference art-world dark house,
// `enableSystem={false}` so the two sites (.in and .art) never silently
// contradict each other on a user's OS-prefers-light device.
export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (failureCount, err: unknown) => {
              const status =
                err && typeof err === "object" && "status" in err
                  ? (err as { status?: number }).status
                  : undefined;
              if (status && status >= 400 && status < 500) return false;
              return failureCount < 2;
            },
            staleTime: 30_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ThemeProvider>
  );
}
