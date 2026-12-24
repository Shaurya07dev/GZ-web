"use client";

import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { browserPushOn, browserPushSupported, enableBrowserPush } from "@/lib/browser-push";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferencesMutation,
  type NotificationPreferences,
} from "@/hooks/useNotificationPreferences";

const never = () => () => {};

/** Shown only where this browser can do it, and until it is on. The switch above then controls it. */
function BrowserPushButton() {
  const available = useSyncExternalStore(never, () => browserPushSupported() && !browserPushOn(), () => false);
  const [state, setState] = useState<"off" | "busy" | "on">("off");
  if (!available || state === "on") return null;

  async function enable() {
    setState("busy");
    try {
      await enableBrowserPush();
      setState("on");
      toast.success("This browser will now show your notifications.");
    } catch (error) {
      setState("off");
      toast.error(error instanceof Error ? error.message : "Couldn't switch notifications on.");
    }
  }

  return (
    <Button variant="outline" size="sm" className="self-start" disabled={state === "busy"} onClick={enable}>
      {state === "busy" ? "Switching on…" : "Show notifications in this browser"}
    </Button>
  );
}

export function NotificationPreferencesCard() {
  const { data: prefs, isPending, isError, refetch } = useNotificationPreferences();
  const update = useUpdateNotificationPreferencesMutation();

  function toggle(key: keyof NotificationPreferences, next: boolean) {
    update.mutate(
      { [key]: next },
      {
        onError: (error) => toast.error(error.message),
      },
    );
  }

  const items: {
    key: keyof NotificationPreferences;
    title: string;
    description: string;
  }[] = [
    {
      key: "whatsappEnabled",
      title: "WhatsApp updates",
      description: "Order, artwork and account updates on your confirmed WhatsApp number. Replying STOP also switches this off.",
    },
    {
      key: "abandonedCart",
      title: "Abandoned cart reminders",
      description: "Email us if you added a piece to your cart but didn't check out.",
    },
    {
      key: "marketing",
      title: "News and announcements",
      description: "Platform updates, new artist drops, feature releases.",
    },
    {
      key: "weeklyDigest",
      title: "Weekly digest",
      description: "New artworks on the marketplace, once a week.",
    },
    {
      key: "pushEnabled",
      title: "Push notifications",
      description: "Allow pushes on devices you've signed in to.",
    },
  ];

  return (
    <div className="max-w-lg">
      <h2 className="font-display text-xl font-semibold text-foreground">
        Notifications
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Emails about your orders, money and account are always sent. Here you
        choose what else reaches you, and where.
      </p>

      <div className="mt-4 flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        {isError && !prefs ? (
          <div role="alert" className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">Couldn&rsquo;t load notification settings.</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        ) : isPending || !prefs ? (
          <Skeleton className="h-20 w-full rounded-md" />
        ) : (
          items.map((item) => (
            <label
              key={item.key}
              htmlFor={`notif-${item.key}`}
              className="flex items-start justify-between gap-4 border-b border-border/60 pb-3 last:border-b-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {item.title}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {item.description}
                </p>
              </div>
              <input
                id={`notif-${item.key}`}
                type="checkbox"
                checked={prefs[item.key]}
                disabled={update.isPending}
                onChange={(e) => toggle(item.key, e.target.checked)}
                className="mt-1 size-4 accent-gold-bright"
              />
            </label>
          ))
        )}
        <BrowserPushButton />
      </div>
    </div>
  );
}
