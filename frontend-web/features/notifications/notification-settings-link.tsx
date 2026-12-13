import Link from "next/link";
import { ChevronRight } from "lucide-react";

export function NotificationSettingsLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 text-sm text-foreground transition-colors hover:border-gold-bright/60"
    >
      <span>
        <span className="block font-medium">Email and push notifications</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">Reminders, news, digest and push.</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
