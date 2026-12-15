// Oeuvre self-custody platform client — Phase 1 foundation.
// Backed by backend/apps/api/src/oeuvre.controller.ts (/v2/oeuvre/*).
//
// This file owns the "opt in" call; the rest of the Oeuvre surface
// (artworks, transfers, NFC, COA) lands in Phase 2 alongside the
// backend endpoints.

import { http } from "@/lib/api";
import type { UserRole } from "@/types/admin";

export const oeuvreService = {
  // Opt an existing marketplace account into Oeuvre self-custody.
  // Idempotent — returns alreadyEnabled: true on repeat calls.
  enable: (): Promise<{ roles: UserRole[]; alreadyEnabled: boolean }> =>
    http.post<{ roles: UserRole[]; alreadyEnabled: boolean }>("/v2/oeuvre/enable", {}),
};
