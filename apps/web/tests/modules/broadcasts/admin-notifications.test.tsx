import { expect, it } from "bun:test";
import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { appFormatter } from "@/i18n/formatting-locale";
import { BroadcastComposer } from "@/modules/broadcasts/components/broadcast-composer";
import { BroadcastDetail } from "@/modules/broadcasts/components/broadcast-detail";
import { type ApiCall, installApi } from "../../helpers/api";
import { profile, signedInCache, TEST_LOCALE } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const ID = "33333333-3333-4333-8333-333333333333";
const ADMIN = "44444444-4444-4444-8444-444444444444";

function broadcast(overrides: Partial<BroadcastDTO> = {}): BroadcastDTO {
  return {
    id: ID,
    status: "draft",
    copy: { [DEFAULT_LOCALE]: { title: "Nouveautés", body: "Le produit change." } },
    link: null,
    channels: ["in_app", "email"],
    target: {
      kind: "everyone",
      organizationId: null,
      userId: null,
      segment: null,
      platforms: [],
      locales: [],
    },
    sendAt: null,
    created: { userId: ADMIN, label: "Ada Admin", at: "2026-11-20T10:00:00.000Z" },
    scheduled: null,
    cancelled: null,
    sentAt: null,
    recipients: 0,
    counts: [],
    revision: 2,
    ...overrides,
  };
}

const adminCache = () => signedInCache(profile({ role: "admin" }));

function showComposer() {
  const calls = installApi({
    "GET /api/v1/admin/broadcast-segments": () => ({ data: { data: [] } }),
    "POST /api/v1/admin/broadcasts": () => ({ data: { data: broadcast() } }),
  });
  renderWithProviders(<BroadcastComposer />, { queryClient: adminCache() });
  return calls;
}

function showDetail(answers: Parameters<typeof installApi>[0] = {}) {
  const calls = installApi({
    "GET /api/v1/admin/broadcasts/{id}": () => ({ data: { data: broadcast() } }),
    "GET /api/v1/admin/broadcasts/{id}/preview": () => ({
      data: {
        data: {
          locale: DEFAULT_LOCALE,
          push: { title: "Nouveautés", body: "Le produit change." },
          inbox: { title: "Nouveautés", body: "Le produit change.", link: "/notifications" },
          email: { subject: "Nouveautés", html: "<p>Le produit change.</p>" },
        },
      },
    }),
    "GET /api/v1/admin/broadcast-audience": () => ({
      data: {
        data: {
          total: 999,
          capped: false,
          byLocale: [],
          byPlatform: [],
          needsConfirmation: true,
        },
      },
    }),
    "POST /api/v1/admin/broadcasts/{id}/schedule": () => ({
      data: { data: broadcast({ status: "sending" }) },
    }),
    ...answers,
  });
  renderWithProviders(<BroadcastDetail id={ID} />, { queryClient: adminCache() });
  return calls;
}

const writes = (calls: ApiCall[], route: ApiCall["route"]) =>
  calls.filter((call) => call.route === route);

it("refuses an announcement without the default locale's words, sending nothing", async () => {
  const calls = showComposer();
  await userEvent.click(
    await screen.findByRole("button", { name: t("broadcasts.composer.create") }),
  );
  const titles = screen.getAllByLabelText(t("broadcasts.composer.title"));
  await waitFor(() => expect(document.activeElement).toBe(titles[0] ?? null));
  expect(titles[0]?.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText(t("common.validation.required")).length).toBeGreaterThan(0);
  expect(writes(calls, "POST /api/v1/admin/broadcasts")).toHaveLength(0);
});

it("puts the API's refusals on the nested fields they name, focusing the first in the form's order", async () => {
  const other = LOCALES.find((locale) => locale !== DEFAULT_LOCALE);
  installApi({
    "GET /api/v1/admin/broadcast-segments": () => ({ data: { data: [] } }),
    "GET /api/v1/admin/broadcast-audience": () => ({
      data: {
        data: { total: 1, capped: false, byLocale: [], byPlatform: [], needsConfirmation: false },
      },
    }),
    "POST /api/v1/admin/broadcasts": () => ({
      error: {
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Validation failed",
        issues: [
          { in: "body", pointer: "/target/userId", message: "Unknown user" },
          { in: "body", pointer: `/copy/${other}/title`, message: "Too long" },
        ],
      },
    }),
  });
  renderWithProviders(<BroadcastComposer />, { queryClient: adminCache() });
  const titles = await screen.findAllByLabelText(t("broadcasts.composer.title"));
  const [body] = screen.getAllByLabelText(t("broadcasts.composer.body"));
  if (!titles[0] || !body) throw new Error("The default locale's fields are missing");
  await userEvent.type(titles[0], "Nouveautés");
  await userEvent.type(body, "Le produit change.");
  const userId = screen.getByLabelText(t("broadcasts.composer.userId"));
  await userEvent.type(userId, ADMIN);
  await userEvent.click(screen.getByRole("button", { name: t("broadcasts.composer.create") }));

  await waitFor(() => expect(document.activeElement).toBe(titles[1] ?? null));
  expect(titles[1]?.getAttribute("aria-invalid")).toBe("true");
  expect(userId.getAttribute("aria-invalid")).toBe("true");
  expect(titles[0].getAttribute("aria-invalid")).toBe("false");
  expect(screen.getAllByText(t("common.validation.invalid"), asWritten)).toHaveLength(2);
  expect(screen.queryByText(t("common.errors.VALIDATION_ERROR"), asWritten)).toBeNull();
});

it("sends the platforms chosen in the audience's query and in the body", async () => {
  const calls = installApi({
    "GET /api/v1/admin/broadcast-segments": () => ({ data: { data: [] } }),
    "GET /api/v1/admin/broadcast-audience": () => ({
      data: {
        data: {
          total: 1,
          capped: false,
          byLocale: [],
          byPlatform: [{ platform: "ios", count: 1 }],
          needsConfirmation: false,
        },
      },
    }),
    "POST /api/v1/admin/broadcasts": () => ({ data: { data: broadcast() } }),
  });
  renderWithProviders(<BroadcastComposer />, { queryClient: adminCache() });
  const [title] = await screen.findAllByLabelText(t("broadcasts.composer.title"));
  const [body] = screen.getAllByLabelText(t("broadcasts.composer.body"));
  if (!title || !body) throw new Error("The default locale's fields are missing");
  await userEvent.type(title, "Nouveautés");
  await userEvent.type(body, "Le produit change.");
  await userEvent.type(screen.getByLabelText(t("broadcasts.composer.userId")), ADMIN);
  const platforms = screen.getByRole("group", { name: t("broadcasts.composer.platforms") });
  await userEvent.click(
    within(platforms).getByRole("button", { name: t("broadcasts.platform.ios") }),
  );
  await userEvent.click(
    within(platforms).getByRole("button", { name: t("broadcasts.platform.android") }),
  );
  await waitFor(() =>
    expect(
      calls.some(
        (call) =>
          call.route === "GET /api/v1/admin/broadcast-audience" &&
          call.params?.platforms === "ios,android",
      ),
    ).toBe(true),
  );
  await userEvent.click(screen.getByRole("button", { name: t("broadcasts.composer.create") }));
  await waitFor(() => expect(writes(calls, "POST /api/v1/admin/broadcasts")).toHaveLength(1));
  const [sent] = writes(calls, "POST /api/v1/admin/broadcasts");
  expect(
    (sent?.body as { target?: { platforms: string[] } } | undefined)?.target?.platforms,
  ).toEqual(["ios", "android"]);
});

it("names the audience's count before sending to everyone, and sends it confirmed", async () => {
  const calls = showDetail();
  const submit = await screen.findByRole("button", {
    name: t("broadcasts.schedule.submitNow"),
  });
  await waitFor(() =>
    expect(calls.some((call) => call.route === "GET /api/v1/admin/broadcast-audience")).toBe(true),
  );
  await userEvent.click(submit);
  const dialog = await screen.findByRole("alertdialog");
  // Under a thousand, so no grouping separator.
  const shown = "999";
  expect(
    within(dialog).getByText(
      t("broadcasts.schedule.confirmEveryone", { count: 999, shown }),
      asWritten,
    ),
  ).not.toBeNull();
  expect(writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule")).toHaveLength(0);
  await userEvent.click(
    within(dialog).getByRole("button", {
      name: t("broadcasts.schedule.confirm", { count: 999, shown }),
    }),
  );
  await waitFor(() =>
    expect(writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule")).toHaveLength(1),
  );
  const [sent] = writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule");
  expect(sent?.body).toEqual({ confirmedAudience: 999 });
  expect(sent?.headers?.["If-Match"]).toBe('"2"');
});

it("schedules at the day the picker holds and the time typed, in the request's zone", async () => {
  const calls = showDetail();
  await userEvent.click(
    await screen.findByRole("button", { name: t("broadcasts.schedule.later") }),
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: t("broadcasts.schedule.on") }),
    "05/12/2099",
  );
  const time = screen.getByLabelText(t("broadcasts.schedule.time", { zone: "UTC" }));
  await userEvent.type(time, "09:30");
  await userEvent.click(screen.getByRole("button", { name: t("broadcasts.schedule.submitAt") }));
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(
    within(dialog).getByRole("button", {
      name: t("broadcasts.schedule.confirm", { count: 999, shown: "999" }),
    }),
  );
  await waitFor(() =>
    expect(writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule")).toHaveLength(1),
  );
  const [sent] = writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule");
  expect(sent?.body).toEqual({ at: "2099-12-05T09:30:00.000Z", confirmedAudience: 999 });
});

it("sends nothing before the audience is counted, and says to wait for it", async () => {
  const calls = showDetail({
    "GET /api/v1/admin/broadcast-audience": () => new Promise(() => {}),
  });
  await userEvent.click(
    await screen.findByRole("button", { name: t("broadcasts.schedule.submitNow") }),
  );
  expect(
    await screen.findByText(t("broadcasts.schedule.audienceLoading"), asWritten),
  ).not.toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(writes(calls, "POST /api/v1/admin/broadcasts/{id}/schedule")).toHaveLength(0);
});

it("says in plain words why a test skipped a channel", async () => {
  showDetail({
    "POST /api/v1/admin/broadcasts/{id}/test": () => ({
      data: {
        data: {
          notificationId: "55555555-5555-4555-8555-555555555555",
          deliveries: [
            { channel: "in_app", status: "delivered", reason: null, dueAt: "2026-11-22T10:00:00Z" },
            {
              channel: "email",
              status: "skipped",
              reason: "address_stopped",
              dueAt: "2026-11-22T10:00:00Z",
            },
          ],
        },
      },
    }),
  });
  await userEvent.click(
    await screen.findByRole("button", { name: t("broadcasts.detail.sendTest") }),
  );
  const result = await screen.findByRole("list", {
    name: t("broadcasts.detail.testResult"),
  });
  expect(
    within(result).getByText(t("broadcasts.reason.address_stopped"), asWritten),
  ).not.toBeNull();
});

it("names no one in the counts' reasons", async () => {
  showDetail({
    "GET /api/v1/admin/broadcasts/{id}": () => ({
      data: {
        data: broadcast({
          status: "sent",
          counts: [
            { channel: "email", platform: null, status: "skipped", reason: "preference", count: 3 },
          ],
        }),
      },
    }),
  });
  const table = await screen.findByRole("table", { name: t("broadcasts.detail.counts") });
  expect(
    within(table).queryByText(t("broadcasts.countReason.preference"), asWritten),
  ).not.toBeNull();
  expect(within(table).queryByText(t("broadcasts.reason.preference"), asWritten)).toBeNull();
});

const sentWith = (status: "pending" | "sent") =>
  broadcast({
    status: "sent",
    sentAt: "2026-11-21T09:00:00.000Z",
    recipients: 3,
    counts: [{ channel: "email", platform: null, status, reason: null, count: 3 }],
  });

it("offers to cancel a sent announcement while some of its deliveries still wait", async () => {
  const calls = showDetail({
    "GET /api/v1/admin/broadcasts/{id}": () => ({ data: { data: sentWith("pending") } }),
    "POST /api/v1/admin/broadcasts/{id}/cancel": () => ({
      data: { data: broadcast({ status: "cancelled" }) },
    }),
  });
  await userEvent.click(
    await screen.findByRole("button", { name: t("broadcasts.detail.cancelAction") }),
  );
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(
    within(dialog).getByRole("button", { name: t("broadcasts.detail.cancelAction") }),
  );
  await waitFor(() =>
    expect(writes(calls, "POST /api/v1/admin/broadcasts/{id}/cancel")).toHaveLength(1),
  );
  const [sent] = writes(calls, "POST /api/v1/admin/broadcasts/{id}/cancel");
  expect(sent?.headers?.["If-Match"]).toBe('"2"');
});

it("offers no cancellation of a sent announcement none of whose deliveries wait", async () => {
  showDetail({
    "GET /api/v1/admin/broadcasts/{id}": () => ({ data: { data: sentWith("sent") } }),
  });
  await screen.findByRole("table", { name: t("broadcasts.detail.counts") });
  expect(screen.queryByRole("button", { name: t("broadcasts.detail.cancelAction") })).toBeNull();
});

it("says a broadcast cancelled for its segment was cancelled by the product, not a person", async () => {
  const at = "2026-11-21T09:00:00.000Z";
  showDetail({
    "GET /api/v1/admin/broadcasts/{id}": () => ({
      data: {
        data: broadcast({
          status: "cancelled",
          cancelled: { userId: null, label: null, at, reason: "segment_gone" },
        }),
      },
    }),
  });
  const when = appFormatter({ locale: TEST_LOCALE, timeZone: "UTC" }).dateTime(new Date(at), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  expect(
    await screen.findByText(t("broadcasts.trail.segmentGone", { at: when }), asWritten),
  ).not.toBeNull();
  expect(screen.queryByText(new RegExp(t("broadcasts.trail.goneAccount")))).toBeNull();
});

it("names who wrote and scheduled it, a gone account as such, never by its id", async () => {
  const at = "2026-11-21T09:00:00.000Z";
  showDetail({
    "GET /api/v1/admin/broadcasts/{id}": () => ({
      data: {
        data: broadcast({
          status: "scheduled",
          sendAt: "2026-11-25T09:00:00.000Z",
          created: { userId: ADMIN, label: "Ada Admin", at },
          scheduled: { userId: null, label: null, at },
        }),
      },
    }),
  });
  const format = appFormatter({ locale: TEST_LOCALE, timeZone: "UTC" });
  const when = (instant: string) =>
    format.dateTime(new Date(instant), { dateStyle: "medium", timeStyle: "short" });
  expect(
    await screen.findByText(
      t("broadcasts.trail.created", { user: "Ada Admin", at: when(at) }),
      asWritten,
    ),
  ).not.toBeNull();
  expect(
    screen.queryByText(
      t("broadcasts.trail.scheduled", {
        user: t("broadcasts.trail.goneAccount"),
        at: when(at),
        sendAt: when("2026-11-25T09:00:00.000Z"),
      }),
      asWritten,
    ),
  ).not.toBeNull();
  expect(screen.queryByText(new RegExp(ADMIN))).toBeNull();
});
