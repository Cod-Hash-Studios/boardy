"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useBroadcastAudience, useScheduleBroadcast } from "@app/data/modules/broadcasts/hooks";
import { isCalendarDay } from "@app/types";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import { instantIn, wallTimeIn } from "@app/utils/calendar";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTimeZone, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { ConfirmAction } from "@/components/confirm-action";
import { DatePicker } from "@/components/date-picker";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField, labelIdOf } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";

const two = (n: number) => String(n).padStart(2, "0");

/** A day as the `DatePicker` holds it, ISO, and a `type="time"` value, `HH:MM`, as a wall time. */
function instantOf(on: string, time: string, zone: string): Date | null {
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (!isCalendarDay(on) || !clock) return null;
  const [year, month, day] = on.split("-").map(Number) as [number, number, number];
  return instantIn({ year, month, day, hour: Number(clock[1]), minute: Number(clock[2]) }, zone);
}

function wallOf(instant: Date, zone: string): { on: string; time: string } {
  const wall = wallTimeIn(instant, zone);
  return {
    on: `${wall.year}-${two(wall.month)}-${two(wall.day)}`,
    time: `${two(wall.hour)}:${two(wall.minute)}`,
  };
}

type ScheduleValues = { when: "now" | "at"; on: string; time: string };

/**
 * Sends now or at a time in the admin's zone.
 * A large audience opens a dialog naming the count, which is sent back as `confirmedAudience`.
 */
export function BroadcastSchedule({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.schedule");
  const v = useValidationMessages();
  const zone = useTimeZone() ?? "UTC";
  const format = useFormatter();
  const say = useOutcome("broadcasts.errors");
  const schedule = useScheduleBroadcast();
  // A target whose organization or person was deleted names no one to count.
  const { kind, organizationId, userId } = broadcast.target;
  const countable =
    (kind !== "organization" || organizationId !== null) && (kind !== "person" || userId !== null);
  const audience = useBroadcastAudience(broadcast.target, countable);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<{ at?: string } | null>(null);

  const form = useAppForm<ScheduleValues>({
    resolver: zodResolver(
      z
        .object({ when: z.enum(["now", "at"]), on: z.string(), time: z.string() })
        .superRefine((values, context) => {
          if (values.when === "now") return;
          if (!isCalendarDay(values.on))
            context.addIssue({ code: "custom", path: ["on"], message: v.required });
          const instant = instantOf(values.on, values.time, zone);
          if (!instant) {
            if (values.time === "")
              context.addIssue({ code: "custom", path: ["time"], message: v.required });
          } else if (instant.getTime() <= Date.now())
            context.addIssue({ code: "custom", path: ["time"], message: t("past") });
        }),
    ),
    defaultValues: {
      when: broadcast.sendAt ? "at" : "now",
      ...(broadcast.sendAt ? wallOf(new Date(broadcast.sendAt), zone) : { on: "", time: "" }),
    },
  });
  const [when, on, time] = useWatch({ control: form.control, name: ["when", "on", "time"] });
  const chosen = when === "at" ? instantOf(on, time, zone) : null;

  const asksConfirmation =
    broadcast.target.kind === "everyone" || audience.data?.needsConfirmation === true;

  async function send(input: { at?: string; confirmedAudience?: number }) {
    await say(schedule.mutateAsync({ id: broadcast.id, revision: broadcast.revision, ...input }), {
      done: input.at ? t("scheduled") : t("sending"),
      handled: (error) => {
        // The audience grew past the bar since it was read, so refetch it and ask.
        if (!(error instanceof ApiRequestError) || error.code !== "BROADCAST_UNCONFIRMED")
          return false;
        void audience.refetch();
        setPending({ at: input.at });
        return true;
      },
      form,
    });
  }

  async function onSubmit(values: ScheduleValues) {
    const instant = values.when === "at" ? instantOf(values.on, values.time, zone) : null;
    const input = instant ? { at: instant.toISOString() } : {};
    // Nothing is sent before the count loads. The API refuses a confirmation below the total anyway.
    if (countable && audience.data === undefined) {
      form.setError("root", { message: t("audienceLoading") });
      return;
    }
    if (asksConfirmation) {
      setPending(input);
      return;
    }
    await send(input);
  }

  const count = audience.data?.total ?? 0;
  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField control={form.control} name="when" label={t("when")}>
        {(field, props) => (
          <ToggleGroup
            type="single"
            variant="segment"
            className="w-fit"
            ref={props.ref}
            id={props.id}
            aria-labelledby={labelIdOf(props.id)}
            value={field.value}
            onValueChange={(value) => {
              if (value === "now" || value === "at") field.onChange(value);
            }}
          >
            <ToggleGroupItem value="now">{t("now")}</ToggleGroupItem>
            <ToggleGroupItem value="at">{t("later")}</ToggleGroupItem>
          </ToggleGroup>
        )}
      </FormField>
      {when === "at" ? (
        <div className="flex flex-wrap gap-(--spacing-form)">
          <FormField control={form.control} name="on" label={t("on")}>
            {(field, props) => (
              <DatePicker
                control={props}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          </FormField>
          <FormField
            control={form.control}
            name="time"
            label={t("time", { zone })}
            description={
              chosen
                ? t("inUtc", {
                    at: format.dateTime(chosen, {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: "UTC",
                    }),
                  })
                : undefined
            }
          >
            {(field, props) => <Input {...field} {...props} type="time" />}
          </FormField>
        </div>
      ) : null}
      <FormSubmit ref={submitRef}>{when === "at" ? t("submitAt") : t("submitNow")}</FormSubmit>
      <ConfirmAction
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        anchor={submitRef}
        title={
          broadcast.target.kind === "everyone"
            ? t("confirmEveryone", { count, shown: format.number(count) })
            : t("confirmMany", { count, shown: format.number(count) })
        }
        description={pending?.at ? t("confirmAt") : t("confirmNow")}
        confirmLabel={t("confirm", { count, shown: format.number(count) })}
        onConfirm={() => {
          const input = pending ?? {};
          setPending(null);
          const confirmed = audience.data?.total;
          void send(confirmed === undefined ? input : { ...input, confirmedAudience: confirmed });
        }}
      />
    </Form>
  );
}
