"use client";

import { Switch } from "@/components/ui/switch";
import {
  useAggregatorSettings,
  useUpdateAggregatorSettingsMutation,
} from "@/hooks/useAggregatorSettings";
import { DeleteAccountCard } from "@/features/account-deletion/delete-account-card";
import { NotificationSettingsLink } from "@/features/notifications/notification-settings-link";

const NOTIFICATION_TOGGLES = [
  { key: "notifyNewAssignment" as const, label: "New artwork assigned or reserved" },
  { key: "notifySaleRecorded" as const, label: "Sale recorded" },
  { key: "notifySettlementProcessed" as const, label: "Settlement processed" },
  {
    key: "notifyExpiryReminder" as const,
    label: "30-day display window expiring soon",
  },
];

export function AggregatorSettingsView() {
  const { data: settings } = useAggregatorSettings();
  const updateMutation = useUpdateAggregatorSettingsMutation();

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-lg border border-border bg-card p-5 sm:p-6">
        <h2 className="font-display text-base font-semibold text-foreground">
          Notifications
        </h2>
        <p className="mt-2 text-xs text-muted-foreground">
          These remember your preference on this browser. All four
          notifications are currently sent by GalleryZone regardless — a
          per-aggregator opt-out is coming in a later update. For urgent
          opt-out requests, email{" "}
          <a
            href="mailto:support@galleryzone.in"
            className="text-gold-bright underline-offset-2 hover:underline"
          >
            support@galleryzone.in
          </a>
          .
        </p>
        <div className="mt-4 flex flex-col divide-y divide-border">
          {NOTIFICATION_TOGGLES.map((toggle) => (
            <div
              key={toggle.key}
              className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <span className="text-sm text-foreground">{toggle.label}</span>
              <Switch
                checked={settings?.[toggle.key] ?? false}
                onCheckedChange={(checked) =>
                  updateMutation.mutate({ [toggle.key]: checked })
                }
              />
            </div>
          ))}
        </div>
      </div>

      <NotificationSettingsLink href="/aggregator/notifications" />

      <DeleteAccountCard />
    </div>
  );
}
