import { expect, it } from "bun:test";
import type { ApiIssue } from "@app/types";
import type { NotificationPreferencesDTO } from "@app/types/modules/notifications/dto";
import { aNotificationPreferences } from "@app/types/modules/notifications/testing";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationPreferences } from "@/modules/notifications/components/notification-preferences";
import { type ApiCall, installApi } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const quiet = (key: string) => t(`notifications.preferences.quiet.${key}`);

/** Answers the read, and each write with what it saved at the next revision, or refuses it so. */
function preferencesApi(first: NotificationPreferencesDTO, refused?: ApiIssue[]) {
  let now = first;
  return installApi({
    "GET /api/v1/notifications/preferences": () => ({ data: { data: now } }),
    "PATCH /api/v1/notifications/preferences": ({ body }) => {
      if (refused)
        return {
          error: {
            status: 400,
            code: "VALIDATION_ERROR",
            message: "Validation failed",
            issues: refused,
          },
        };
      const { quietFrom, quietTo, timeZone } = body as Partial<NotificationPreferencesDTO>;
      now = {
        ...now,
        ...(quietFrom === undefined ? {} : { quietFrom, quietTo, timeZone }),
        revision: now.revision + 1,
      };
      return { data: { data: now } };
    },
  });
}

const writes = (calls: ApiCall[]) =>
  calls
    .filter((call) => call.method === "PATCH")
    .map(({ headers, body }) => ({ ifMatch: headers?.["If-Match"], body }));

async function setQuietHours(from: string, to: string) {
  // Each time is chosen in its select's list; an empty one is its "none".
  const choose = async (field: HTMLElement, clock: string) => {
    await userEvent.click(field);
    await userEvent.click(await screen.findByRole("option", { name: clock || quiet("none") }));
  };
  await choose(await screen.findByLabelText(quiet("from")), from);
  await choose(screen.getByLabelText(quiet("to")), to);
  await userEvent.click(screen.getByRole("button", { name: quiet("save") }));
}

it("saves quiet hours as minutes of the day, in the app's zone, at the revision read", async () => {
  const calls = preferencesApi(aNotificationPreferences());
  renderWithProviders(<NotificationPreferences pushKeys={null} />, {
    queryClient: signedInCache(),
    timeZone: "Europe/Paris",
  });

  await setQuietHours("22:00", "07:30");

  expect(await screen.findByText(quiet("saved"), asWritten)).not.toBeNull();
  expect(writes(calls)).toEqual([
    {
      ifMatch: '"5"',
      body: { quietFrom: 22 * 60, quietTo: 7 * 60 + 30, timeZone: "Europe/Paris" },
    },
  ]);
});

it("refuses one time without the other, or the same time twice, sending nothing", async () => {
  const calls = preferencesApi(aNotificationPreferences());
  renderWithProviders(<NotificationPreferences pushKeys={null} />, {
    queryClient: signedInCache(),
  });

  await setQuietHours("22:00", "");
  expect(await screen.findByText(quiet("both"), asWritten)).not.toBeNull();
  await setQuietHours("22:00", "22:00");
  expect(await screen.findByText(quiet("same"), asWritten)).not.toBeNull();

  const to = screen.getByLabelText(quiet("to"));
  expect(to.getAttribute("aria-invalid")).toBe("true");
  expect(writes(calls)).toEqual([]);
});

it("marks the time the API refuses, in the person's language, and focuses it", async () => {
  preferencesApi(aNotificationPreferences(), [
    { in: "body", pointer: "/quietTo", message: "Too big" },
  ]);
  renderWithProviders(<NotificationPreferences pushKeys={null} />, {
    queryClient: signedInCache(),
  });

  await setQuietHours("22:00", "07:00");

  const to = screen.getByLabelText(quiet("to"));
  await waitFor(() => expect(to.getAttribute("aria-invalid")).toBe("true"));
  expect(screen.queryByText(t("common.validation.invalid"), asWritten)).not.toBeNull();
  expect(screen.queryByText(/Too big/)).toBeNull();
  expect(document.activeElement).toBe(to);
});

it("switches a channel off under the revision read, the mandatory one left on", async () => {
  const calls = preferencesApi(aNotificationPreferences());
  renderWithProviders(<NotificationPreferences pushKeys={null} />, {
    queryClient: signedInCache(),
  });
  const push = await screen.findByRole("switch", {
    name: t("notifications.preferences.channel.push"),
  });
  const inApp = screen.getByRole("switch", {
    name: new RegExp(t("notifications.preferences.channel.in_app")),
  });
  expect(inApp.getAttribute("aria-disabled")).toBe("true");

  await userEvent.click(push);

  expect(await screen.findByText(t("notifications.preferences.saved"), asWritten)).not.toBeNull();
  expect(writes(calls)).toEqual([
    {
      ifMatch: '"5"',
      body: { channels: [{ type: "broadcast_sent", channel: "push", enabled: false }] },
    },
  ]);
});

it("says a person's emails are stopped, and resumes them under the revision read", async () => {
  let resumed = false;
  const now = () => aNotificationPreferences(resumed ? { revision: 6 } : { emailStopped: true });
  const calls = installApi({
    "GET /api/v1/notifications/preferences": () => ({ data: { data: now() } }),
    "PATCH /api/v1/notifications/preferences": () => {
      resumed = true;
      return { data: { data: now() } };
    },
  });
  renderWithProviders(<NotificationPreferences pushKeys={null} />, {
    queryClient: signedInCache(),
  });
  expect(
    await screen.findByText(t("notifications.preferences.emailStopped.title"), asWritten),
  ).not.toBeNull();
  expect(
    screen.getByText(t("notifications.preferences.emailStopped.stillBlocked"), asWritten),
  ).not.toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: t("notifications.preferences.emailStopped.resume") }),
  );
  await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
  const [patch] = calls.filter((call) => call.method === "PATCH");
  expect(patch?.body).toEqual({ resumeEmail: true });
  expect(patch?.headers?.["If-Match"]).toBe('"5"');
  await waitFor(() =>
    expect(
      screen.queryByText(t("notifications.preferences.emailStopped.title"), asWritten),
    ).toBeNull(),
  );
});
