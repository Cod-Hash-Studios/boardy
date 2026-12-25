"use client";
import {
  useBroadcast,
  useBroadcastPreview,
  useCancelBroadcast,
  useTestBroadcast,
} from "@app/data/modules/broadcasts/hooks";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import type {
  BroadcastCountDTO,
  BroadcastDTO,
  BroadcastTestDTO,
} from "@app/types/modules/broadcasts/dto";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { type Column, DataTable } from "@/components/data-table/data-table";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useErrorMessage } from "@/hooks/use-error-message";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { Link } from "@/i18n/navigation";
import { BroadcastStatusBadge, useTargetLabel } from "./broadcast-labels";
import { BroadcastSchedule } from "./broadcast-schedule";

/** One broadcast for a platform admin: preview, test send, schedule, cancellation, counts and trail. */
export function BroadcastDetail({ id }: { id: string }) {
  const t = useTranslations("broadcasts");
  const errorMessage = useErrorMessage("broadcasts.errors");
  const query = useBroadcast(id);
  const broadcast = query.data;
  const editable = broadcast?.status === "draft" || broadcast?.status === "scheduled";
  return (
    <Page>
      <PageHeader
        parents={[{ label: t("title"), href: "/admin/notifications" }]}
        title={broadcast?.copy[DEFAULT_LOCALE]?.title ?? t("detailTitle")}
        description={broadcast ? <BroadcastStatusBadge status={broadcast.status} /> : undefined}
        actions={
          editable ? (
            <Link
              href={{ pathname: "/admin/notifications/[id]/edit", params: { id } }}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("edit")}
            </Link>
          ) : undefined
        }
      />
      <QueryState query={query} skeleton="h-96 w-full" error={errorMessage}>
        {(loaded) => <Sections broadcast={loaded} />}
      </QueryState>
    </Page>
  );
}

function Sections({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.detail");
  const open = broadcast.status === "draft" || broadcast.status === "scheduled";
  // A sent broadcast's deliveries can wait hours in the drain, so it stays cancellable while one is pending.
  const cancellable =
    open ||
    broadcast.status === "sending" ||
    (broadcast.status === "sent" &&
      broadcast.counts.some((row) => row.status === "pending" && row.count > 0));
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      <Section title={t("target")}>
        <TargetSummary broadcast={broadcast} />
      </Section>
      <Section title={t("preview")}>
        <Previews broadcast={broadcast} />
      </Section>
      <Section title={t("test")} description={t("testDescription")}>
        <TestSend broadcast={broadcast} />
      </Section>
      {open ? (
        <Section title={t("send")}>
          <BroadcastSchedule broadcast={broadcast} />
        </Section>
      ) : null}
      {cancellable ? (
        <Section title={t("cancel")}>
          <Cancel broadcast={broadcast} />
        </Section>
      ) : null}
      <Section title={t("counts")}>
        <Counts broadcast={broadcast} />
      </Section>
      <Section title={t("trail")}>
        <Trail broadcast={broadcast} />
      </Section>
    </div>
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
    <section className="flex flex-col gap-(--spacing-stack)">
      <div className="flex flex-col gap-1">
        <h2 className="type-heading">{title}</h2>
        {description ? <p className="type-caption text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

function TargetSummary({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts");
  const targetLabel = useTargetLabel();
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-1">
      <span className="type-body">{targetLabel(broadcast.target)}</span>
      <span className="type-caption text-muted-foreground">
        {broadcast.channels.map((channel) => t(`composer.channel.${channel}`)).join(", ")}
        {" · "}
        {broadcast.link ?? t("detail.noLink")}
      </span>
      <span className="type-caption text-muted-foreground">
        {t("detail.recipients", {
          count: broadcast.recipients,
          shown: format.number(broadcast.recipients),
        })}
      </span>
    </div>
  );
}

function Previews({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.detail");
  const tl = useTranslations("common.locale");
  const written = LOCALES.filter((locale) => broadcast.copy[locale] !== undefined);
  const [locale, setLocale] = useState<Locale>(written[0] ?? DEFAULT_LOCALE);
  return (
    <div className="flex flex-col gap-(--spacing-stack)">
      {written.length > 1 ? (
        <ToggleGroup
          type="single"
          variant="segment"
          className="w-fit"
          aria-label={t("previewLocale")}
          value={locale}
          onValueChange={(value) => {
            const chosen = written.find((option) => option === value);
            if (chosen) setLocale(chosen);
          }}
        >
          {written.map((option) => (
            <ToggleGroupItem key={option} value={option}>
              {tl(option)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      <Preview id={broadcast.id} locale={locale} />
    </div>
  );
}

function Preview({ id, locale }: { id: string; locale: Locale }) {
  const t = useTranslations("broadcasts.detail");
  const preview = useBroadcastPreview(id, locale);
  return (
    <QueryState query={preview} skeleton="h-96 w-full" error={t("previewError")}>
      {(data) => (
        <div className="flex flex-col gap-(--spacing-stack)">
          <div className="flex flex-col gap-1">
            <span className="type-label text-muted-foreground">{t("push")}</span>
            <div className="flex max-w-sm flex-col gap-1 rounded-surface bg-muted p-4">
              <span className="type-body-strong">{data.push.title}</span>
              <span className="type-caption">{data.push.body}</span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="type-label text-muted-foreground">{t("inbox")}</span>
            <div className="flex flex-col gap-1 rounded-surface bg-muted p-4">
              <span className="type-body-strong">{data.inbox.title}</span>
              <span className="type-body">{data.inbox.body}</span>
              <span className="type-caption text-muted-foreground">{data.inbox.link}</span>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="type-label text-muted-foreground">{t("email")}</span>
            <span className="type-body-strong">{data.email.subject}</span>
            {/* An empty `sandbox` runs no script and reaches nothing. */}
            <iframe
              sandbox=""
              srcDoc={data.email.html}
              title={t("emailFrame", { subject: data.email.subject })}
              className="h-96 w-full rounded-surface bg-background"
            />
          </div>
        </div>
      )}
    </QueryState>
  );
}

/** The skip reasons the delivery log writes. Any other is a provider's code, shown as such. */
const REASONS = [
  "preference",
  "quiet_hours",
  "address_stopped",
  "no_address",
  "unconfigured",
  "cancelled",
  "left_organization",
  "unknown_type",
] as const;
type Reason = (typeof REASONS)[number];
const isReason = (reason: string): reason is Reason =>
  (REASONS as readonly string[]).includes(reason);

/** `reason` addresses the admin about their test send. `countReason` names no one, for the counts. */
export function useReasonLabel(list: "reason" | "countReason") {
  const t = useTranslations(`broadcasts.${list}`);
  return (reason: string | null) =>
    reason === null ? "" : isReason(reason) ? t(reason) : t("other", { code: reason });
}

function TestSend({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts");
  const say = useOutcome("broadcasts.errors");
  const send = useTestBroadcast();
  const reasonLabel = useReasonLabel("reason");
  const format = useFormatter();
  const [result, setResult] = useState<BroadcastTestDTO | null>(null);

  async function onTest() {
    const sent = await say(send.mutateAsync({ id: broadcast.id }), { done: t("detail.tested") });
    if (sent) setResult(sent.value);
  }

  return (
    <div className="flex flex-col gap-(--spacing-stack)">
      <Button variant="outline" className="self-start" pending={send.isPending} onClick={onTest}>
        {t("detail.sendTest")}
      </Button>
      {result ? (
        <ul className="flex flex-col gap-2" aria-label={t("detail.testResult")}>
          {result.deliveries.map((delivery) => (
            <li key={delivery.channel} className="flex flex-col gap-1">
              <span className="type-body-strong">
                {t(`composer.channel.${delivery.channel}`)}
                {" · "}
                {t(`delivery.${delivery.status}`)}
              </span>
              {delivery.reason ? (
                <span className="type-caption text-muted-foreground">
                  {reasonLabel(delivery.reason)}
                </span>
              ) : null}
              {delivery.status === "pending" ? (
                <span className="type-caption text-muted-foreground">
                  {t("detail.dueAt", {
                    at: format.dateTime(new Date(delivery.dueAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Cancel({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.detail");
  const say = useOutcome("broadcasts.errors");
  const cancel = useCancelBroadcast();
  return (
    <ConfirmAction
      title={t("cancelConfirm")}
      description={t("cancelDescription")}
      confirmLabel={t("cancelAction")}
      destructive
      onConfirm={() =>
        void say(cancel.mutateAsync({ id: broadcast.id, revision: broadcast.revision }), {
          done: t("cancelled"),
        })
      }
      trigger={
        <Button variant="destructive" className="self-start" pending={cancel.isPending}>
          {t("cancelAction")}
        </Button>
      }
    />
  );
}

function Counts({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts");
  const reasonLabel = useReasonLabel("countReason");
  const format = useFormatter();
  if (broadcast.counts.length === 0)
    return <p className="type-body text-muted-foreground">{t("detail.noCounts")}</p>;
  const keyOf = (row: BroadcastCountDTO) =>
    [row.channel, row.platform ?? "", row.status, row.reason ?? ""].join("|");
  const columns: [Column<BroadcastCountDTO>, ...Column<BroadcastCountDTO>[]] = [
    { header: t("columns.channel"), cell: (row) => t(`composer.channel.${row.channel}`) },
    {
      header: t("columns.platform"),
      cell: (row) => (row.platform ? t(`platform.${row.platform}`) : ""),
    },
    { header: t("columns.status"), cell: (row) => t(`delivery.${row.status}`) },
    { header: t("columns.reason"), cell: (row) => reasonLabel(row.reason) },
    { header: t("columns.count"), cell: (row) => format.number(row.count), numeric: true },
  ];
  return (
    <DataTable
      label={t("detail.counts")}
      rows={broadcast.counts}
      rowKey={keyOf}
      rowName={keyOf}
      columns={columns}
      dense
    />
  );
}

function Trail({ broadcast }: { broadcast: BroadcastDTO }) {
  const t = useTranslations("broadcasts.trail");
  const format = useFormatter();
  const when = (at: string) =>
    format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short" });
  // The label is `null` once the account is gone.
  const who = (label: string | null) => label ?? t("goneAccount");
  const lines = [
    t("created", { user: who(broadcast.created.label), at: when(broadcast.created.at) }),
    ...(broadcast.scheduled
      ? [
          t("scheduled", {
            user: who(broadcast.scheduled.label),
            at: when(broadcast.scheduled.at),
            sendAt: broadcast.sendAt ? when(broadcast.sendAt) : "",
          }),
        ]
      : []),
    ...(broadcast.sentAt ? [t("sent", { at: when(broadcast.sentAt) })] : []),
    ...(broadcast.cancelled
      ? [
          // The product itself cancels a broadcast whose segment it removed.
          broadcast.cancelled.reason === "segment_gone"
            ? t("segmentGone", { at: when(broadcast.cancelled.at) })
            : t("cancelled", {
                user: who(broadcast.cancelled.label),
                at: when(broadcast.cancelled.at),
              }),
        ]
      : []),
  ];
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line) => (
        <li key={line} className="type-body">
          {line}
        </li>
      ))}
    </ul>
  );
}
