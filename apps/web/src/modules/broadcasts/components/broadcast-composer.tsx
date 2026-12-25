"use client";

import {
  useBroadcastAudience,
  useBroadcastSegments,
  useCreateBroadcast,
  useUpdateBroadcast,
} from "@app/data/modules/broadcasts/hooks";
import {
  type BroadcastCopy,
  DEFAULT_LOCALE,
  isUuid,
  LIMITS,
  LOCALES,
  type Locale,
} from "@app/types";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import {
  BROADCAST_TARGET_KINDS,
  type BroadcastTargetKind,
} from "@app/types/modules/broadcasts/enums";
import {
  DEVICE_PLATFORMS,
  type DevicePlatform,
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
} from "@app/types/modules/notifications/enums";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { type UseFormReturn, useWatch } from "react-hook-form";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField, labelIdOf } from "@/components/form-field";
import { QueryState } from "@/components/query-state";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useFormatter } from "@/hooks/use-formatter";
import { type RefusedFields, useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { useValidationMessages } from "@/lib/validation";

/**
 * Creates or changes a platform announcement.
 * The default locale's words are required, another's optional but whole.
 * Every locale gets a section, not a tab, because a refused submit focuses a field a closed tab would hide.
 */
type Words = { title: string; body: string };
type Values = {
  copy: Record<Locale, Words>;
  link: string;
  channels: NotificationChannel[];
  kind: BroadcastTargetKind;
  organizationId: string;
  userId: string;
  segment: string;
  locales: Locale[];
  platforms: DevicePlatform[];
};

const OTHER_LOCALES = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

const emptyCopy = () =>
  Object.fromEntries(LOCALES.map((locale) => [locale, { title: "", body: "" }])) as Record<
    Locale,
    Words
  >;

const NEW_VALUES: Values = {
  copy: emptyCopy(),
  link: "",
  channels: ["in_app"],
  kind: "person",
  organizationId: "",
  userId: "",
  segment: "",
  locales: [],
  platforms: [],
};

const valuesOf = (broadcast: BroadcastDTO): Values => ({
  copy: Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      { title: broadcast.copy[locale]?.title ?? "", body: broadcast.copy[locale]?.body ?? "" },
    ]),
  ) as Record<Locale, Words>,
  link: broadcast.link ?? "",
  channels: broadcast.channels,
  kind: broadcast.target.kind,
  organizationId: broadcast.target.organizationId ?? "",
  userId: broadcast.target.userId ?? "",
  segment: broadcast.target.segment ?? "",
  locales: broadcast.target.locales,
  platforms: broadcast.target.platforms,
});

/** The API's refused field paths mapped to the form's fields, in the form's order. */
const FIELDS: RefusedFields<Values> = {
  ...Object.fromEntries(
    [DEFAULT_LOCALE, ...OTHER_LOCALES].flatMap((locale) =>
      (["title", "body"] as const).map((part) => [
        `copy.${locale}.${part}`,
        `copy.${locale}.${part}`,
      ]),
    ),
  ),
  link: "link",
  channels: "channels",
  "target.organizationId": "organizationId",
  "target.userId": "userId",
  "target.segment": "segment",
  "target.locales": "locales",
  "target.platforms": "platforms",
};

function targetOf(
  values: Pick<Values, "kind" | "organizationId" | "userId" | "segment" | "locales" | "platforms">,
) {
  return {
    kind: values.kind,
    organizationId: values.kind === "organization" ? values.organizationId.trim() : null,
    userId: values.kind === "person" ? values.userId.trim() : null,
    segment: values.kind === "segment" ? values.segment : null,
    locales: values.locales,
    platforms: values.platforms,
  };
}

/** A locale left empty is left out of the copy. */
function inputOf(values: Values) {
  const copy: BroadcastCopy = {};
  for (const locale of LOCALES) {
    const words = values.copy[locale];
    if (locale === DEFAULT_LOCALE || words.title.trim() !== "" || words.body.trim() !== "")
      copy[locale] = { title: words.title.trim(), body: words.body.trim() };
  }
  const link = values.link.trim();
  return {
    copy,
    link: link === "" ? null : link,
    channels: values.channels,
    target: targetOf(values),
  };
}

function useSchema() {
  const v = useValidationMessages();
  const t = useTranslations("broadcasts.composer");
  const title = z.string().trim().max(LIMITS.broadcastTitle, v.tooLong(LIMITS.broadcastTitle));
  const body = z.string().trim().max(LIMITS.broadcastBody, v.tooLong(LIMITS.broadcastBody));
  const words = z.object({ title, body }).superRefine((value, context) => {
    // Another locale's words are optional, but whole once begun.
    if (value.title === "" && value.body === "") return;
    if (value.title === "")
      context.addIssue({ code: "custom", path: ["title"], message: v.required });
    if (value.body === "")
      context.addIssue({ code: "custom", path: ["body"], message: v.required });
  });
  const required = z.object({ title: title.min(1, v.required), body: body.min(1, v.required) });
  return z
    .object({
      copy: z.object(
        Object.fromEntries(
          LOCALES.map((locale) => [locale, locale === DEFAULT_LOCALE ? required : words]),
        ) as Record<Locale, typeof words>,
      ),
      link: z
        .string()
        .trim()
        .max(LIMITS.broadcastBody, v.tooLong(LIMITS.broadcastBody))
        .refine((link) => link === "" || link.startsWith("/"), t("linkInvalid")),
      channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, t("channelsRequired")),
      kind: z.enum(BROADCAST_TARGET_KINDS),
      organizationId: z.string().trim(),
      userId: z.string().trim(),
      segment: z.string(),
      locales: z.array(z.enum(LOCALES)),
      platforms: z.array(z.enum(DEVICE_PLATFORMS)),
    })
    .superRefine((values, context) => {
      const named = { organization: "organizationId", person: "userId" } as const;
      for (const [kind, field] of Object.entries(named)) {
        if (values.kind !== kind) continue;
        const value = values[field];
        if (value === "") context.addIssue({ code: "custom", path: [field], message: v.required });
        else if (!isUuid(value))
          context.addIssue({ code: "custom", path: [field], message: t("idInvalid") });
      }
      if (values.kind === "segment" && values.segment === "")
        context.addIssue({ code: "custom", path: ["segment"], message: v.required });
    });
}

export function BroadcastComposer({ broadcast }: { broadcast?: BroadcastDTO }) {
  return broadcast ? <EditComposer broadcast={broadcast} /> : <CreateComposer />;
}

function CreateComposer() {
  const t = useTranslations("broadcasts.composer");
  const say = useOutcome("broadcasts.errors");
  const router = useRouter();
  const create = useCreateBroadcast();
  const form = useAppForm<Values>({
    resolver: zodResolver(useSchema()),
    defaultValues: NEW_VALUES,
  });

  async function onSubmit(values: Values) {
    const created = await say(create.mutateAsync(inputOf(values)), {
      done: t("created"),
      form,
      fields: FIELDS,
    });
    if (!created) return;
    form.reset(values);
    router.push({ pathname: "/admin/notifications/[id]", params: { id: created.value.id } });
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-section)">
      <ComposerFields form={form} submit={t("create")} />
    </Form>
  );
}

function EditComposer({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.composer");
  const say = useOutcome("broadcasts.errors");
  const router = useRouter();
  const update = useUpdateBroadcast();
  const row = useRowForm({
    row: broadcast,
    values: valuesOf,
    revisionOf: (row) => row.revision,
    resolver: zodResolver(useSchema()),
  });
  const { form } = row;

  async function onSubmit(values: Values) {
    const saved = await say(
      update.mutateAsync({ id: broadcast.id, revision: row.revision, ...inputOf(values) }),
      {
        done: t("saved"),
        form,
        fields: FIELDS,
      },
    );
    if (!saved) return;
    row.saved(saved.value);
    router.push({ pathname: "/admin/notifications/[id]", params: { id: broadcast.id } });
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-section)"
    >
      <RevisionConflict rowForm={row} />
      <ComposerFields form={form} submit={t("save")} />
    </Form>
  );
}

function ComposerFields({ form, submit }: { form: UseFormReturn<Values>; submit: string }) {
  const t = useTranslations("broadcasts.composer");
  const tl = useTranslations("common.locale");
  return (
    <>
      <Section title={tl(DEFAULT_LOCALE)} description={t("defaultLocale")}>
        <LocaleFields form={form} locale={DEFAULT_LOCALE} />
      </Section>
      {OTHER_LOCALES.map((locale) => (
        <Section key={locale} title={tl(locale)} description={t("otherLocale")}>
          <LocaleFields form={form} locale={locale} />
        </Section>
      ))}
      <Section title={t("delivery")}>
        <FormField
          control={form.control}
          name="link"
          label={t("link")}
          description={t("linkDescription")}
        >
          {(field, props) => (
            <Input {...field} {...props} autoComplete="off" placeholder="/dashboard" />
          )}
        </FormField>
        <FormField control={form.control} name="channels" label={t("channels")}>
          {(field, props) => (
            <ToggleGroup
              type="multiple"
              variant="outline"
              className="flex-wrap"
              ref={props.ref}
              id={props.id}
              aria-labelledby={labelIdOf(props.id)}
              aria-describedby={props["aria-describedby"]}
              aria-invalid={props["aria-invalid"]}
              value={field.value}
              onValueChange={(value) => field.onChange(value)}
            >
              {NOTIFICATION_CHANNELS.map((channel) => (
                <ToggleGroupItem key={channel} value={channel}>
                  {t(`channel.${channel}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        </FormField>
      </Section>
      <Section title={t("target")}>
        <TargetFields form={form} />
      </Section>
      <FormSubmit>{form.formState.isSubmitting ? t("submitting") : submit}</FormSubmit>
    </>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-(--spacing-form)">
      <div className="flex flex-col gap-1">
        <h2 className="type-heading">{title}</h2>
        {description ? <p className="type-caption text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

function LocaleFields({ form, locale }: { form: UseFormReturn<Values>; locale: Locale }) {
  const t = useTranslations("broadcasts.composer");
  return (
    <>
      <FormField control={form.control} name={`copy.${locale}.title`} label={t("title")}>
        {(field, props) => <Input {...field} {...props} autoComplete="off" />}
      </FormField>
      <FormField control={form.control} name={`copy.${locale}.body`} label={t("body")}>
        {(field, props) => <Textarea rows={4} {...field} {...props} />}
      </FormField>
    </>
  );
}

function TargetFields({ form }: { form: UseFormReturn<Values> }) {
  const t = useTranslations("broadcasts");
  const tl = useTranslations("common.locale");
  const kind = useWatch({ control: form.control, name: "kind" });
  const segments = useBroadcastSegments();
  return (
    <>
      <FormField control={form.control} name="kind" label={t("composer.kind")}>
        {(field, props) => (
          <Select onValueChange={field.onChange} value={field.value}>
            <SelectTrigger {...props}>
              <SelectValue>{t(`kind.${field.value}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {BROADCAST_TARGET_KINDS.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(`kind.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      {kind === "organization" ? (
        <FormField
          control={form.control}
          name="organizationId"
          label={t("composer.organizationId")}
        >
          {(field, props) => <Input {...field} {...props} autoComplete="off" />}
        </FormField>
      ) : null}
      {kind === "person" ? (
        <FormField control={form.control} name="userId" label={t("composer.userId")}>
          {(field, props) => <Input {...field} {...props} autoComplete="off" />}
        </FormField>
      ) : null}
      {kind === "segment" ? (
        <FormField
          control={form.control}
          name="segment"
          label={t("composer.segment")}
          description={
            segments.data && segments.data.length === 0 ? t("composer.noSegment") : undefined
          }
        >
          {(field, props) => (
            <Select onValueChange={field.onChange} value={field.value}>
              <SelectTrigger {...props}>
                <SelectValue>
                  {segments.data?.find((segment) => segment.id === field.value)?.label ??
                    t("composer.segmentPlaceholder")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(segments.data ?? []).map((segment) => (
                  <SelectItem key={segment.id} value={segment.id}>
                    {segment.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
      ) : null}
      <FormField
        control={form.control}
        name="locales"
        label={t("composer.locales")}
        description={t("composer.localesDescription")}
      >
        {(field, props) => (
          <ToggleGroup
            type="multiple"
            variant="outline"
            className="flex-wrap"
            ref={props.ref}
            id={props.id}
            aria-labelledby={labelIdOf(props.id)}
            aria-describedby={props["aria-describedby"]}
            value={field.value}
            onValueChange={(value) => field.onChange(value)}
          >
            {LOCALES.map((locale) => (
              <ToggleGroupItem key={locale} value={locale}>
                {tl(locale)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </FormField>
      <FormField
        control={form.control}
        name="platforms"
        label={t("composer.platforms")}
        description={t("composer.platformsDescription")}
      >
        {(field, props) => (
          <ToggleGroup
            type="multiple"
            variant="outline"
            className="flex-wrap"
            ref={props.ref}
            id={props.id}
            aria-labelledby={labelIdOf(props.id)}
            aria-describedby={props["aria-describedby"]}
            value={field.value}
            onValueChange={(value) => field.onChange(value)}
          >
            {DEVICE_PLATFORMS.map((platform) => (
              <ToggleGroupItem key={platform} value={platform}>
                {t(`platform.${platform}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </FormField>
      <Audience form={form} />
    </>
  );
}

/** The live audience count, fetched once the target names its subject. */
function Audience({ form }: { form: UseFormReturn<Values> }) {
  const t = useTranslations("broadcasts.audience");
  const tl = useTranslations("common.locale");
  const tp = useTranslations("broadcasts.platform");
  const format = useFormatter();
  const [kind, organizationId, userId, segment, locales, platforms] = useWatch({
    control: form.control,
    name: ["kind", "organizationId", "userId", "segment", "locales", "platforms"],
  });
  const target = targetOf({ kind, organizationId, userId, segment, locales, platforms });
  const complete =
    (kind !== "organization" || isUuid(target.organizationId ?? "")) &&
    (kind !== "person" || isUuid(target.userId ?? "")) &&
    (kind !== "segment" || segment !== "");
  const audience = useBroadcastAudience(target, complete);
  return (
    <div className="flex flex-col gap-1 rounded-surface bg-muted p-4" aria-live="polite">
      <span className="type-label">{t("title")}</span>
      {complete ? (
        <QueryState query={audience} line skeleton="h-6 w-48" error={t("loadError")}>
          {(data) => (
            <>
              <span className="type-body-strong">
                {data.capped
                  ? t("atLeast", { count: data.total, shown: format.number(data.total) })
                  : t("count", { count: data.total, shown: format.number(data.total) })}
              </span>
              {data.byLocale.length > 0 ? (
                <span className="type-caption text-muted-foreground">
                  {data.byLocale
                    .map(({ locale, count }) => `${tl(locale)} ${format.number(count)}`)
                    .join(" · ")}
                </span>
              ) : null}
              {data.byPlatform.length > 0 ? (
                <span className="type-caption text-muted-foreground">
                  {data.byPlatform
                    .map(({ platform, count }) => `${tp(platform)} ${format.number(count)}`)
                    .join(" · ")}
                </span>
              ) : null}
              {data.needsConfirmation ? (
                <span className="type-caption text-muted-foreground">{t("confirmAhead")}</span>
              ) : null}
            </>
          )}
        </QueryState>
      ) : (
        <span className="type-caption text-muted-foreground">{t("incomplete")}</span>
      )}
    </div>
  );
}
