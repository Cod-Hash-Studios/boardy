"use client";

import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from "@app/data/modules/notifications/hooks";
import type { NotificationPreferencesDTO } from "@app/types/modules/notifications/dto";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/query-state";
import { SettingsSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useOutcome } from "@/hooks/use-outcome";
import type { WebPushKeys } from "@/lib/push/push";
import { PushSwitch } from "./push-switch";
import { QuietHoursForm } from "./quiet-hours-form";

/** Each switch saves as it changes, under the revision read. Quiet hours use the browser's zone. */
export function NotificationPreferences({ pushKeys }: { pushKeys: WebPushKeys | null }) {
  const t = useTranslations("notifications.preferences");
  const preferences = useNotificationPreferences();
  return (
    <QueryState
      query={preferences}
      skeleton={<SettingsSkeleton groups={2} rows={2} />}
      error={t("loadError")}
    >
      {(data) => (
        <div className="flex flex-col gap-(--spacing-section)">
          <PushSwitch keys={pushKeys} />
          {data.emailStopped ? <EmailStopped preferences={data} /> : null}
          <ChannelChoices preferences={data} />
          <QuietHoursForm preferences={data} />
        </div>
      )}
    </QueryState>
  );
}

function ChannelChoices({ preferences }: { preferences: NotificationPreferencesDTO }) {
  const t = useTranslations("notifications.preferences");
  const update = useUpdateNotificationPreferences();
  const say = useOutcome("notifications.errors");
  return (
    <ul className="flex flex-col gap-(--spacing-form) rounded-surface bg-card p-4">
      {preferences.types.map((type) => (
        <li
          key={type.type}
          className="grid gap-(--spacing-field) md:grid-cols-action md:items-center md:gap-(--spacing-card)"
        >
          <div className="flex min-w-0 flex-col">
            <span className="type-body-strong">{type.label}</span>
            <span className="type-body text-muted-foreground">{type.description}</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 md:flex-nowrap md:justify-end">
            {type.channels.map((choice) => {
              const id = `${type.type}-${choice.channel}`;
              return (
                <div key={choice.channel} className="flex items-center gap-2">
                  <Switch
                    id={id}
                    checked={choice.enabled}
                    disabled={choice.mandatory || update.isPending}
                    onCheckedChange={(enabled) =>
                      say(
                        update.mutateAsync({
                          channels: [{ type: type.type, channel: choice.channel, enabled }],
                          revision: preferences.revision,
                        }),
                        { done: t("saved") },
                      )
                    }
                  />
                  <Label htmlFor={id}>
                    {t(`channel.${choice.channel}`)}
                    {choice.mandatory ? ` (${t("mandatory")})` : ""}
                  </Label>
                </div>
              );
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The provider reported the address undeliverable, so no email goes out until `resumeEmail`.
 * Mail that still bounces means the provider blocks the address, which only support can lift.
 */
function EmailStopped({ preferences }: { preferences: NotificationPreferencesDTO }) {
  const t = useTranslations("notifications.preferences.emailStopped");
  const update = useUpdateNotificationPreferences();
  const say = useOutcome("notifications.errors");
  return (
    <Alert variant="warning">
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-(--spacing-field)">
        <p>{t("description")}</p>
        <p>{t("stillBlocked")}</p>
        <Button
          variant="outline"
          pending={update.isPending}
          onClick={() =>
            say(update.mutateAsync({ resumeEmail: true, revision: preferences.revision }), {
              done: t("resumed"),
            })
          }
        >
          {t("resume")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
