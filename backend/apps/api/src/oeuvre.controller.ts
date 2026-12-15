// Oeuvre (self-custody collector platform, galleryzone.art) — Phase 1
// foundation. See docs/OEUVRE_PLAN.md for the full product spec.
//
// This file owns the minimum surface needed to flip a marketplace
// account into also-oeuvre: appending "oeuvre" to the user's roles
// array. Phase 2 lands the artworks / transfers / NFC / COA endpoints
// here too, under the same /v2/oeuvre/* tree.
//
// Routes:
//   POST /v2/oeuvre/enable  — any signed-in — add "oeuvre" to roles[]

import { Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { Collections, type Db, type UserDoc, type UserRole } from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";

@Controller("v2/oeuvre")
export class OeuvreController {
  constructor(@Inject(DB) private readonly db: Db) {}

  // Opt an existing account into Oeuvre self-custody. Idempotent: calling
  // twice is a no-op on the second call. The user keeps their primary
  // role (customer/artist/aggregator); "oeuvre" is appended to the
  // optional `roles[]` array which drives the mode-switcher in the app
  // header on multi-role accounts. A fresh signup on galleryzone.art
  // (handled by auth/register, not here) creates the user with primary
  // role = "oeuvre" and doesn't go through this endpoint.
  //
  // Any authenticated role may call this — we don't let unauthenticated
  // users opt in because the user needs an account first, and we don't
  // gate it on primary role because every existing role is a valid
  // candidate for also doing self-custody.
  @Roles("customer", "artist", "aggregator")
  @HttpCode(200)
  @Post("enable")
  async enable(@Req() req: AuthenticatedRequest): Promise<{ roles: UserRole[]; alreadyEnabled: boolean }> {
    const ref = this.db.collection(Collections.users).doc(req.authUser.uid);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const user = snap.data() as UserDoc | undefined;
      if (!user) {
        // Callers should always come through after RolesGuard has loaded
        // the user doc, so this is a genuinely unexpected state — throw
        // the raw conflict so the error surfaces rather than silently
        // writing a partial doc.
        throw new Error(`enable: user ${req.authUser.uid} has no Firestore profile`);
      }
      const existing = user.roles ?? [user.role];
      if (existing.includes("oeuvre")) {
        return { roles: existing, alreadyEnabled: true };
      }
      const roles: UserRole[] = [...existing, "oeuvre"];
      tx.update(ref, { roles });
      // Audit log the opt-in so admin can see adoption + reverse it if
      // the user asks. Written in the same transaction so an aborted
      // write never leaves a dangling audit row.
      tx.create(this.db.collection(Collections.auditLog).doc(), {
        adminId: req.authUser.uid, // self-serve action; the user IS the actor
        action: "oeuvre.enabled",
        entityType: "user",
        entityId: req.authUser.uid,
        entityLabel: null,
        detail: { previousRoles: existing },
        createdAt: new Date(),
      });
      return { roles, alreadyEnabled: false };
    });
  }
}
