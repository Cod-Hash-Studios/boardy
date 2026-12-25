"use client";

import { useUpdateNotificationPreferences } from "@app/data/modules/notifications/hooks";
import type { NotificationPreferencesDTO } from "@app/types/modules/notifications/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTimeZone, useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit } from "@/components/form";
import { FormField } from "@/components/form-field";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOutcome } from "@/hooks/use-outcome";

type QuietValues = { from: string; to: string };

const MINUTES_IN_HOUR = 60;

function clockOf(minutes: number | null): string {
  if (minutes === null) return "";
  const hours = String(Math.floor(minutes / MINUTES_IN_HOUR)).padStart(2, "0");
  return `${hours}:${String(minutes % MINUTES_IN_HOUR).padStart(2, "0")}`;
}

/** Every half hour of a day, as the form holds a time. */
const CLOCKS = Array.from({ length: 48 }, (_, half) => clockOf(half * 30));
/** The choice of no time: Base UI's select keeps an empty string for "nothing chosen". */
const NONE = "none";

function minutesOf(clock: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  return match ? Number(match[1]) * MINUTES_IN_HOUR + Number(match[2]) : null;
}

/** No push or email between the two times, in the browser's zone. Saved under the preferences' revision. */
export function QuietHoursForm({ preferences }: { preferences: NotificationPreferencesDTO }) {
  const t = useTranslations("notifications.preferences.quiet");
  const zone = useTimeZone() ?? "UTC";
  const say = useOutcome("notifications.errors");
  const update = useUpdateNotificationPreferences();
  const schema = z
    .object({ from: z.string(), to: z.string() })
    .refine((values) => (values.from === "") === (values.to === ""), {
      message: t("both"),
      path: ["to"],
    })
    .refine((values) => values.from === "" || values.from !== values.to, {
      message: t("same"),
      path: ["to"],
    });
  const row = useRowForm({
    row: preferences,
    values: (row) => ({ from: clockOf(row.quietFrom), to: clockOf(row.quietTo) }),
    revisionOf: (row) => row.revision,
    resolver: zodResolver(schema),
  });
  const { form } = row;

  async function onSubmit(values: QuietValues) {
    const saved = await say(
      update.mutateAsync({
        quietFrom: minutesOf(values.from),
        quietTo: minutesOf(values.to),
        timeZone: values.from === "" ? (preferences.timeZone ?? null) : zone,
        revision: row.revision,
      }),
      { done: t("saved"), form, fields: { quietFrom: "from", quietTo: "to" } },
    );
    if (saved) row.saved(saved.value);
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-form) rounded-surface bg-card p-4"
    >
      <RevisionConflict rowForm={row} />
      <div className="flex flex-col gap-1">
        <span className="type-body-strong">{t("title")}</span>
        <span className="type-body text-muted-foreground">
          {t("description", { zone: preferences.timeZone ?? zone })}
        </span>
      </div>
      <div className="flex flex-wrap items-end gap-(--spacing-form)">
        {(["from", "to"] as const).map((name) => (
          <FormField key={name} control={form.control} name={name} label={t(name)} className="w-36">
            {(field, props) => (
              <Select
                value={field.value === "" ? NONE : field.value}
                onValueChange={(value) => field.onChange(value === NONE ? "" : value)}
              >
                <SelectTrigger {...props} ref={field.ref} className="w-full">
                  <SelectValue>{field.value === "" ? t("none") : field.value}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("none")}</SelectItem>
                  {/* A time saved before, off the half hour, stays a choice. */}
                  {[...new Set([field.value, ...CLOCKS])]
                    .filter(Boolean)
                    .sort()
                    .map((clock) => (
                      <SelectItem key={clock} value={clock}>
                        {clock}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        ))}
        <FormSubmit className="ms-auto self-end">{t("save")}</FormSubmit>
      </div>
    </Form>
  );
}
