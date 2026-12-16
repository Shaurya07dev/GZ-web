"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuthState } from "./use-auth";

/**
 * Hook every logged-in page calls at the top. Redirects to /sign-in
 * while the auth state is loading or absent. Returns `{ ready: true }`
 * once a user is signed in; pages conditionally render on that.
 */
export function useRequireAuth(): { ready: boolean } {
  const router = useRouter();
  const { user, loading } = useAuthState();

  useEffect(() => {
    if (!loading && !user) router.replace("/sign-in");
  }, [user, loading, router]);

  return { ready: !loading && !!user };
}
