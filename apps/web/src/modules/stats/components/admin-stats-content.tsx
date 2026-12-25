"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useAdminStats } from "@app/data/modules/stats/hooks";
import { type CalendarDay, LIMITS } from "@app/types";
import type { StatsNumbersDTO } from "@app/types/modules/stats/dto";
import { dayStartIn } from "@app/utils/calendar";
import { ChartColumn, TrendingDown, TrendingUp } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { type Column, DataTable } from "@/components/data-table/data-table";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFormatter } from "@/hooks/use-formatter";
import { currencyFractionDigits } from "@/i18n/formatting-locale";
import { cn } from "@/lib/utils";
import { PeriodLinks } from "./stats-periods";
import { PersonsChart } from "./stats-persons-chart";

/**
 * A platform admin's statistics for the URL's window, beside the previous period.
 * A figure the purge took reads unknown, never 0.
 */

type Window = { from: string; to: string };

/** Must match the API's windows in `productNumbers()`. */
const ACTIVE_DAYS = { weekly: 7, monthly: 30 } as const;
type Compared<T> = { current: T; previous: T };

interface FigureRow {
  key: string;
  label: string;
  cells: ReactNode[];
}

/** A figure the purge took is `null`, unknown rather than nothing, so it never counts as empty. */
export function countsNothing(numbers: StatsNumbersDTO): boolean {
  return (
    numbers.visitors.total.current?.visitors === 0 &&
    numbers.persons.signedUp.current.total === 0 &&
    numbers.organizations.created.current === 0 &&
    numbers.actives.monthly.current === 0
  );
}

/** A window the API refused, such as one too long, which a retry cannot mend. */
const refusedAsAsked = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "VALIDATION_ERROR";

export function AdminStatsContent({ window }: { window: Window | null }) {
  const t = useTranslations("stats");
  const query = useAdminStats(window);
  const answered = query.data?.window;
  const format = useFormatter();
  const day = (value: string) =>
    format.dateTime(dayStartIn(value as CalendarDay, "UTC"), {
      dateStyle: "medium",
      timeZone: "UTC",
    });
  return (
    <Page width="wide">
      <PageHeader
        title={t("title")}
        description={
          answered
            ? t("window", {
                from: day(answered.from),
                to: day(answered.to),
                previousFrom: day(answered.previousFrom),
                previousTo: day(answered.previousTo),
                zone: answered.zone,
              })
            : undefined
        }
        actions={answered ? <PeriodLinks shown={answered} /> : undefined}
      />
      <QueryState
        query={query}
        skeleton="h-96 w-full"
        error={(error) => (refusedAsAsked(error) ? t("tooLong") : t("loadError"))}
        retries={(error) => !refusedAsAsked(error)}
        empty={{
          when: countsNothing,
          icon: ChartColumn,
          title: t("empty.title"),
          description: t("empty.description"),
        }}
      >
        {(numbers) => <Figures numbers={numbers} />}
      </QueryState>
    </Page>
  );
}

function Figures({ numbers }: { numbers: StatsNumbersDTO }) {
  const t = useTranslations("stats");
  const format = useFormatter();
  const unknown = <span className="text-muted-foreground">{t("unknown")}</span>;
  const count = (value: number | null) => (value === null ? unknown : format.number(value));
  // Under five, no exact figure, so it cannot single a person out.
  const visitors = (value: number | null) => {
    if (value === null) return unknown;
    if (value > 0 && value < 5) return t("fewerThanFive");
    return format.number(value);
  };
  const compared = (
    figures: Compared<number | null>,
    cell: (value: number | null) => ReactNode = count,
  ) => [cell(figures.current), cell(figures.previous)];

  const total = numbers.visitors.total;
  const stage = (pick: (stages: NonNullable<typeof total.current>) => number) => ({
    current: total.current ? pick(total.current) : null,
    previous: total.previous ? pick(total.previous) : null,
  });
  const visitorStages = (stages: Compared<{ visitors: number } | null>) =>
    compared(
      { current: stages.current?.visitors ?? null, previous: stages.previous?.visitors ?? null },
      visitors,
    );

  const persons = numbers.persons;
  const unknownPlatform = (counts: { total: number; web: number; mobile: number }) =>
    counts.total - counts.web - counts.mobile;
  const personStages = (
    [
      ["signedUp", persons.signedUp],
      ["onboarded", persons.onboarded],
      ["activated", persons.activated],
      ...(persons.trial ? [["trial", persons.trial] as const] : []),
      ...(persons.paying ? [["paying", persons.paying] as const] : []),
    ] as const
  ).map(([key, figures]) => ({ key, label: t(`persons.${key}`), figures }));
  const platformsUnknown = personStages.some(
    ({ figures }) => unknownPlatform(figures.current) > 0 || unknownPlatform(figures.previous) > 0,
  );
  // Revenue is left out: its `null` means no source, not unknown.
  const anyUnknown = hasNull([
    numbers.visitors,
    numbers.organizations.active,
    numbers.actives,
    numbers.cohorts.map((cohort) => cohort.retained),
  ]);

  const comparedColumns = (first: string): FigureColumns => [
    { header: first, cell: (row) => row.label },
    { header: t("columns.current"), cell: (row) => row.cells[0], numeric: true },
    { header: t("columns.previous"), cell: (row) => row.cells[1], numeric: true },
  ];

  const visits = stage((s) => s.visitors);
  const PANEL = "flex flex-col gap-(--spacing-form)";
  const GRID = "grid gap-(--spacing-form) lg:grid-cols-2";

  return (
    <div className="flex flex-col gap-(--spacing-form)">
      <ul className="grid grid-cols-2 gap-(--spacing-form) lg:grid-cols-4">
        <Kpi label={t("visitors.visitors")} figures={visits} cell={visitors} atLeast={5} />
        <Kpi
          label={t("persons.signedUp")}
          figures={{
            current: persons.signedUp.current.total,
            previous: persons.signedUp.previous.total,
          }}
          cell={count}
        />
        <Kpi label={t("kpi.organizations")} figures={numbers.organizations.created} cell={count} />
        <Kpi
          label={t("actives.monthly", { days: ACTIVE_DAYS.monthly })}
          figures={numbers.actives.monthly}
          cell={count}
        />
      </ul>
      <Tabs defaultValue="acquisition" className={PANEL}>
        <TabsList aria-label={t("tabs.label")}>
          <TabsTrigger value="acquisition">{t("tabs.acquisition")}</TabsTrigger>
          <TabsTrigger value="persons">{t("tabs.persons")}</TabsTrigger>
          <TabsTrigger value="activity">{t("tabs.activity")}</TabsTrigger>
          {numbers.revenue ? <TabsTrigger value="revenue">{t("tabs.revenue")}</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="acquisition" className={PANEL}>
          <div className={GRID}>
            <Section title={t("sections.visitors")}>
              <FigureTable
                label={t("sections.visitors")}
                columns={comparedColumns(t("columns.figure"))}
                rows={[
                  {
                    key: "visitors",
                    label: t("visitors.visitors"),
                    cells: compared(
                      stage((s) => s.visitors),
                      visitors,
                    ),
                  },
                  {
                    key: "signUpPage",
                    label: t("visitors.signUpPage"),
                    cells: compared(
                      stage((s) => s.signUpPage),
                      visitors,
                    ),
                  },
                  {
                    key: "signUpStarted",
                    label: t("visitors.signUpStarted"),
                    cells: compared(
                      stage((s) => s.signUpStarted),
                      visitors,
                    ),
                  },
                  ...(total.current?.onboarding ?? []).map(({ step }, index) => ({
                    key: `step-${step}`,
                    label: step,
                    cells: compared(
                      stage((s) => s.onboarding[index]?.visitors ?? 0),
                      visitors,
                    ),
                  })),
                ]}
              />
            </Section>
            <Section title={t("sections.platforms")}>
              <FigureTable
                label={t("sections.platforms")}
                columns={comparedColumns(t("columns.source"))}
                rows={numbers.visitors.byPlatform.map(({ platform, stages }) => ({
                  key: platform,
                  label: t(`platforms.${platform}`),
                  cells: visitorStages(stages),
                }))}
              />
            </Section>
            <Section title={t("sections.channels")}>
              <FigureTable
                label={t("sections.channels")}
                columns={comparedColumns(t("columns.channel"))}
                rows={numbers.visitors.byChannel.map(({ channel, stages }) => ({
                  key: channel ?? "",
                  label: channel ?? t("channels.none"),
                  cells: visitorStages(stages),
                }))}
              />
            </Section>
            <Section title={t("sections.entries")}>
              <FigureTable
                label={t("sections.entries")}
                columns={comparedColumns(t("columns.entry"))}
                rows={numbers.visitors.byEntry.map(({ entry, stages }) => ({
                  key: entry,
                  label: entry,
                  cells: visitorStages(stages),
                }))}
              />
            </Section>
          </div>
          <p className="type-caption text-muted-foreground">{t("notes.estimate")}</p>
          <p className="type-caption text-muted-foreground">{t("notes.signUpStarted")}</p>
        </TabsContent>
        <TabsContent value="persons" className={PANEL}>
          <div className="grid gap-(--spacing-form) lg:grid-cols-3">
            <Section title={t("chart.title")}>
              <PersonsChart
                stages={personStages.map(({ key, label, figures }) => ({
                  key,
                  label,
                  current: figures.current.total,
                  previous: figures.previous.total,
                }))}
              />
            </Section>
            <Section
              className="lg:col-span-2"
              title={t("sections.persons")}
              notes={platformsUnknown ? [t("notes.platformUnknown")] : []}
            >
              <FigureTable
                label={t("sections.persons")}
                columns={[
                  { header: t("columns.figure"), cell: (row) => row.label },
                  { header: t("columns.current"), cell: (row) => row.cells[0], numeric: true },
                  { header: t("columns.web"), cell: (row) => row.cells[1], numeric: true },
                  { header: t("columns.mobile"), cell: (row) => row.cells[2], numeric: true },
                  {
                    header: t("columns.platformUnknown"),
                    cell: (row) => row.cells[3],
                    numeric: true,
                  },
                  { header: t("columns.previous"), cell: (row) => row.cells[4], numeric: true },
                ]}
                rows={personStages.map(({ key, label, figures }) => ({
                  key,
                  label,
                  cells: [
                    format.number(figures.current.total),
                    format.number(figures.current.web),
                    format.number(figures.current.mobile),
                    format.number(unknownPlatform(figures.current)),
                    format.number(figures.previous.total),
                  ],
                }))}
              />
            </Section>
          </div>
        </TabsContent>
        <TabsContent value="activity" className={PANEL}>
          <div className={GRID}>
            <Section title={t("sections.organizations")}>
              <FigureTable
                label={t("sections.organizations")}
                columns={comparedColumns(t("columns.figure"))}
                rows={(["created", "active", "activated"] as const).map((key) => ({
                  key,
                  label: t(`organizations.${key}`),
                  cells: compared(numbers.organizations[key]),
                }))}
              />
            </Section>
            <Section title={t("sections.actives")}>
              <FigureTable
                label={t("sections.actives")}
                columns={comparedColumns(t("columns.figure"))}
                rows={[
                  {
                    key: "daily",
                    label: t("actives.daily"),
                    cells: compared(numbers.actives.daily),
                  },
                  {
                    key: "weekly",
                    label: t("actives.weekly", { days: ACTIVE_DAYS.weekly }),
                    cells: compared(numbers.actives.weekly),
                  },
                  {
                    key: "monthly",
                    label: t("actives.monthly", { days: ACTIVE_DAYS.monthly }),
                    cells: compared(numbers.actives.monthly),
                  },
                  {
                    key: "lapsed",
                    label: t("actives.lapsed"),
                    cells: compared(numbers.actives.lapsed),
                  },
                ]}
              />
            </Section>
          </div>
          {numbers.cohorts.length > 0 ? (
            <Section title={t("sections.cohorts")}>
              <Cohorts cohorts={numbers.cohorts} count={count} />
            </Section>
          ) : null}
        </TabsContent>
        {numbers.revenue ? (
          <TabsContent value="revenue" className={PANEL}>
            <Section title={t("sections.revenue")}>
              <FigureTable
                label={t("sections.revenue")}
                columns={[
                  { header: t("columns.source"), cell: (row) => row.label },
                  {
                    header: t("revenue.trialsStarted"),
                    cell: (row) => row.cells[0],
                    numeric: true,
                  },
                  { header: t("revenue.paying"), cell: (row) => row.cells[1], numeric: true },
                  {
                    header: t("revenue.monthlyRevenue"),
                    cell: (row) => row.cells[2],
                    numeric: true,
                  },
                ]}
                rows={numbers.revenue.map(({ name, platform, figures: { current } }) => ({
                  key: `${name}-${platform}`,
                  label: `${name} (${t(`platforms.${platform}`)})`,
                  cells: [
                    format.number(current.trialsStarted),
                    format.number(current.paying),
                    // In the currency's own minor unit: cents, none for the yen, fils for the dinar.
                    format.number(
                      current.monthlyRevenue.amountMinor /
                        10 ** currencyFractionDigits(format, current.monthlyRevenue.currency),
                      {
                        style: "currency",
                        currency: current.monthlyRevenue.currency,
                      },
                    ),
                  ],
                }))}
              />
            </Section>
          </TabsContent>
        ) : null}
      </Tabs>
      {anyUnknown ? (
        <p className="type-caption text-muted-foreground">
          {t("notes.unknown", { months: LIMITS.statsKeptMonths })}
        </p>
      ) : null}
    </div>
  );
}

function hasNull(value: unknown): boolean {
  if (value === null) return true;
  if (Array.isArray(value)) return value.some(hasNull);
  if (typeof value === "object") return Object.values(value as object).some(hasNull);
  return false;
}

type FigureColumns = readonly [Column<FigureRow>, ...Column<FigureRow>[]];

function FigureTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: FigureColumns;
  rows: FigureRow[];
}) {
  const t = useTranslations("stats");
  if (rows.length === 0) return <p className="type-body text-muted-foreground">{t("noRows")}</p>;
  return (
    <DataTable
      label={label}
      rows={rows}
      rowKey={(row) => row.key}
      rowName={(row) => row.label}
      columns={columns}
      dense
      inCard
    />
  );
}

/**
 * One headline figure beside the previous period's. The change is said only between two known
 * figures, and for visitors only when both are exact, so no percentage gives away a count under five.
 */
function Kpi({
  label,
  figures,
  cell,
  atLeast = 0,
}: {
  label: string;
  figures: Compared<number | null>;
  cell: (value: number | null) => ReactNode;
  atLeast?: number;
}) {
  const t = useTranslations("stats");
  const format = useFormatter();
  const { current, previous } = figures;
  const change =
    current !== null && previous !== null && previous > 0 && Math.min(current, previous) >= atLeast
      ? (current - previous) / previous
      : null;
  const Trend = change !== null && change < 0 ? TrendingDown : TrendingUp;
  return (
    <li>
      <Card size="sm" className="h-full">
        <CardContent className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">{label}</span>
          <span className="type-display">{cell(current)}</span>
          <span className="flex flex-wrap items-center gap-2 type-caption text-muted-foreground">
            {change !== null && change !== 0 ? (
              <span
                className={cn(
                  "flex items-center gap-1",
                  change > 0 ? "text-success-text" : "text-destructive-text",
                )}
              >
                <Trend aria-hidden className="size-4" />
                {format.number(change, {
                  style: "percent",
                  signDisplay: "exceptZero",
                  maximumFractionDigits: 0,
                })}
              </span>
            ) : null}
            <span>{t.rich("kpi.previous", { value: () => cell(previous) })}</span>
          </span>
        </CardContent>
      </Card>
    </li>
  );
}

function Section({
  title,
  notes = [],
  className,
  children,
}: {
  title: string;
  notes?: string[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle as="h2">{title}</CardTitle>
        {notes.map((note) => (
          <CardDescription key={note}>{note}</CardDescription>
        ))}
      </CardHeader>
      <CardContent className="flex flex-col gap-(--spacing-stack)">{children}</CardContent>
    </Card>
  );
}

function Cohorts({
  cohorts,
  count,
}: {
  cohorts: StatsNumbersDTO["cohorts"];
  count: (value: number | null) => ReactNode;
}) {
  const t = useTranslations("stats");
  const format = useFormatter();
  const weeks = Math.max(...cohorts.map((cohort) => cohort.retained?.length ?? 0), 0);
  const day = (value: string) =>
    format.dateTime(dayStartIn(value as CalendarDay, "UTC"), {
      dateStyle: "medium",
      timeZone: "UTC",
    });
  return (
    <FigureTable
      label={t("sections.cohorts")}
      columns={[
        { header: t("cohorts.label"), cell: (row) => row.label },
        { header: t("cohorts.size"), cell: (row) => row.cells[0], numeric: true },
        ...Array.from({ length: weeks }, (_, week) => ({
          header: t("cohorts.week", { week }),
          cell: (row: FigureRow) => row.cells[week + 1],
          numeric: true,
        })),
      ]}
      rows={cohorts.map((cohort) => ({
        key: cohort.from,
        label: t("cohorts.cohort", { day: day(cohort.from) }),
        cells: [
          format.number(cohort.size),
          ...Array.from({ length: weeks }, (_, week) =>
            cohort.retained === null ? count(null) : count(cohort.retained[week] ?? null),
          ),
        ],
      }))}
    />
  );
}
