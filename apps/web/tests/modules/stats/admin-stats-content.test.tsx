import { expect, it } from "bun:test";
import type { StatsNumbersDTO } from "@app/types/modules/stats/dto";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { appFormatter } from "@/i18n/formatting-locale";
import { AdminStatsContent } from "@/modules/stats/components/admin-stats-content";
import { installApi } from "../../helpers/api";
import { profile, signedInCache, TEST_LOCALE } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

const WINDOW = { from: "2026-11-01", to: "2026-11-30" };

const stages = (visitors: number) => ({
  visitors,
  signUpPage: 0,
  signUpStarted: 0,
  onboarding: [],
});

const persons = (total: number, web = total, mobile = 0) => ({
  current: { total, web, mobile },
  previous: { total: 0, web: 0, mobile: 0 },
});

function numbers(overrides: Partial<StatsNumbersDTO> = {}): StatsNumbersDTO {
  return {
    window: {
      ...WINDOW,
      previousFrom: "2026-10-02",
      previousTo: "2026-10-31",
      zone: "Europe/Paris",
    },
    visitors: {
      total: { current: stages(40), previous: stages(12) },
      byPlatform: [{ platform: "web", stages: { current: stages(40), previous: stages(12) } }],
      byChannel: [],
      byEntry: [],
    },
    persons: {
      signedUp: persons(7),
      onboarded: persons(5),
      activated: persons(2),
      trial: null,
      paying: null,
    },
    organizations: {
      created: { current: 4, previous: 1 },
      active: { current: 4, previous: 1 },
      activated: { current: 1, previous: 0 },
    },
    actives: {
      daily: { current: 3, previous: 1 },
      weekly: { current: 5, previous: 2 },
      monthly: { current: 7, previous: 2 },
      lapsed: { current: 0, previous: 0 },
    },
    cohorts: [],
    revenue: null,
    ...overrides,
  };
}

/** The figures sit behind tabs, the acquisition's shown first. */
async function openTab(tab: "persons" | "activity" | "revenue") {
  await userEvent.click(await screen.findByRole("tab", { name: t(`stats.tabs.${tab}`) }));
}

function show(answer: StatsNumbersDTO, window: typeof WINDOW | null = WINDOW) {
  const calls = installApi({ "GET /api/v1/admin/stats": () => ({ data: { data: answer } }) });
  renderWithProviders(<AdminStatsContent window={window} />, {
    queryClient: signedInCache(profile({ role: "admin" })),
  });
  return calls;
}

it("reads a cell of 3 visitors as fewer than 5, never the count", async () => {
  show(
    numbers({
      visitors: {
        ...numbers().visitors,
        byEntry: [{ entry: "/pricing", stages: { current: stages(3), previous: stages(0) } }],
      },
    }),
  );
  const entries = await screen.findByRole("table", { name: t("stats.sections.entries") });
  const row = within(entries).getByRole("row", { name: /\/pricing/ });
  expect(within(row).getByText(t("stats.fewerThanFive")).textContent).toBe(
    t("stats.fewerThanFive"),
  );
  expect(within(row).queryByText("3")).toBeNull();
  // A zero identifies nobody, so it is shown.
  expect(within(row).queryByText("0")).not.toBeNull();
});

it("reads a figure the purge took as unknown, never as zero", async () => {
  show(
    numbers({
      actives: {
        daily: { current: 3, previous: null },
        weekly: { current: 5, previous: null },
        monthly: { current: 7, previous: null },
        lapsed: { current: null, previous: null },
      },
    }),
  );
  await openTab("activity");
  const actives = await screen.findByRole("table", { name: t("stats.sections.actives") });
  const daily = within(actives).getByRole("row", {
    name: new RegExp(t("stats.actives.daily")),
  });
  expect(within(daily).getByText(t("stats.unknown")).textContent).toBe(t("stats.unknown"));
  expect(within(daily).queryByText("0")).toBeNull();
  expect(screen.queryByText(t("stats.notes.unknown", { months: 25 }), asWritten)).not.toBeNull();
});

it("says each figure's window and zone, and that visitors are estimates", async () => {
  show(numbers());
  expect(await screen.findByText(t("stats.notes.estimate"), asWritten)).not.toBeNull();
  expect(screen.queryByText(/Europe\/Paris/)).not.toBeNull();
});

it("counts a person on no platform in a column of their own, said why", async () => {
  show(numbers({ persons: { ...numbers().persons, signedUp: persons(7, 4, 1) } }));
  await openTab("persons");
  const table = await screen.findByRole("table", { name: t("stats.sections.persons") });
  const row = within(table).getByRole("row", {
    name: new RegExp(t("stats.persons.signedUp")),
  });
  // 7 in all, 4 on the web, 1 on mobile, so 2 unknown.
  expect(within(row).queryByText("2")).not.toBeNull();
  expect(screen.queryByText(t("stats.notes.platformUnknown"), asWritten)).not.toBeNull();
});

it("shows the empty pattern for a window with nothing in it", async () => {
  const none = { current: 0, previous: 0 };
  show(
    numbers({
      visitors: {
        total: { current: stages(0), previous: stages(0) },
        byPlatform: [],
        byChannel: [],
        byEntry: [],
      },
      persons: {
        signedUp: persons(0),
        onboarded: persons(0),
        activated: persons(0),
        trial: null,
        paying: null,
      },
      organizations: { created: none, active: none, activated: none },
      actives: { daily: none, weekly: none, monthly: none, lapsed: none },
    }),
  );
  expect(await screen.findByText(t("stats.empty.title"))).not.toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
});

it("reads a window the purge took as unknown, never as nothing counted", async () => {
  const none = { current: 0, previous: 0 };
  const purged = { current: null, previous: null };
  show(
    numbers({
      window: {
        from: "2019-01-01",
        to: "2019-01-31",
        previousFrom: "2018-12-01",
        previousTo: "2018-12-31",
        zone: "Europe/Paris",
      },
      visitors: { total: purged, byPlatform: [], byChannel: [], byEntry: [] },
      persons: {
        signedUp: persons(0),
        onboarded: persons(0),
        activated: persons(0),
        trial: null,
        paying: null,
      },
      organizations: { created: none, active: purged, activated: none },
      actives: { daily: purged, weekly: purged, monthly: purged, lapsed: purged },
    }),
  );
  await openTab("activity");
  const actives = await screen.findByRole("table", { name: t("stats.sections.actives") });
  expect(within(actives).getAllByText(t("stats.unknown")).length).toBeGreaterThan(0);
  expect(screen.queryByText(t("stats.empty.title"))).toBeNull();
});

it("writes each source's money in its currency's own minor unit", async () => {
  const money = (amountMinor: number, currency: string) => ({
    trialsStarted: 0,
    paying: 1,
    monthlyRevenue: { amountMinor, currency },
  });
  show(
    numbers({
      revenue: [
        {
          name: "Yen",
          platform: "web",
          figures: { current: money(1500, "JPY"), previous: money(0, "JPY") },
        },
        {
          name: "Dinar",
          platform: "mobile",
          figures: { current: money(1500, "KWD"), previous: money(0, "KWD") },
        },
      ],
    }),
  );
  await openTab("revenue");
  const revenue = await screen.findByRole("table", { name: t("stats.sections.revenue") });
  const format = appFormatter({ locale: TEST_LOCALE, timeZone: "UTC" });
  // The yen has no minor unit, and the dinar has three digits.
  const yen = format.number(1500, { style: "currency", currency: "JPY" });
  const dinars = format.number(1.5, { style: "currency", currency: "KWD" });
  expect(within(revenue).getByRole("row", { name: /Yen/ }).textContent).toContain(yen);
  expect(within(revenue).getByRole("row", { name: /Dinar/ }).textContent).toContain(dinars);
});

it("says a window too long is to be shortened, with no retry that cannot succeed", async () => {
  installApi({
    "GET /api/v1/admin/stats": () => ({
      error: { message: "too long", code: "VALIDATION_ERROR", status: 400 },
    }),
  });
  renderWithProviders(<AdminStatsContent window={{ from: "2020-01-01", to: "2026-11-30" }} />, {
    queryClient: signedInCache(profile({ role: "admin" })),
  });
  expect(await screen.findByText(t("stats.tooLong"), asWritten)).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("common.retry") })).toBeNull();
});
