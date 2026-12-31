import { useQuery } from "@tanstack/react-query";
import { http, isApiError } from "@/lib/api";
import type { CurrentUser } from "@/services/authService";

// Not in authService: that imports the Firebase SDK, and this hook is on public
// pages. Null when signed out or without a profile.
async function fetchMe(): Promise<CurrentUser | null> {
  try {
    return await http.get<CurrentUser>("/v1/auth/me");
  } catch (error) {
    if (isApiError(error, 401)) return null;
    throw error;
  }
}

// The signed-in account from GET /v1/auth/me. Every portal shell, greeting
// and "acted by" label reads from here — never from a fixture identity.
export function useCurrentUser() {
  return useQuery({
    queryKey: ["current-user"],
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
  });
}

export function initialsOf(name: string | null | undefined): string {
  if (!name) return "";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export type { CurrentUser };
