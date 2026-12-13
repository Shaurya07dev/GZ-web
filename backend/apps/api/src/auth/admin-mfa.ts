// BH-24: the admin console issues refunds and payouts, so its accounts need a
// second factor. Off until ADMIN_MFA_REQUIRED=true: the accounts have to be
// enrolled first, or this locks every admin out.

export function lacksSecondFactor(
  user: { role: string; roleGrants?: string[] },
  secondFactor: boolean,
  required: boolean = process.env.ADMIN_MFA_REQUIRED === "true",
): boolean {
  const isAdmin = user.role === "admin" || (user.roleGrants ?? []).includes("platform_admin");
  return required && isAdmin && !secondFactor;
}
