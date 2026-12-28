import { expect, it } from "bun:test";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { aVersion } from "@app/types/modules/versions/testing";
import { MINUTE } from "@app/utils/time";
import { screen, waitFor, waitForElementToBeRemoved, within } from "@testing-library/react";
import { VersionsPanel } from "@/modules/boards/components/board-versions";
import { installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";

it("HIS-01: a pass said under way is no longer said once its link's calm has passed, and the history is read again", async () => {
  const calls = installApi({
    "GET /api/v1/boards/{id}/versions": () => ({ data: success([]) }),
  });
  // Its link wrote for the last time a calm ago: the pass ends about now, with no change to say so.
  const lastWriteAt = new Date(Date.now() - VERSION_LIMITS.passIdleMinutes * MINUTE).toISOString();
  renderWithProviders(
    <VersionsPanel
      board={{ id: BOARD, myAccess: "edit", pass: { agent: "Claude Code", lastWriteAt } }}
      viewing={null}
      onView={() => {}}
      onClose={() => {}}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const said = t("boards.board.versions.underWay.title", { agent: "Claude Code" });
  // Said from the first render, before any read: no wait that a loaded machine could outrun.
  expect(screen.queryByText(said)).not.toBeNull();
  // Never `expect(element).toBeNull()` polled: Bun writes the whole element out at each miss, a second
  // of work here, so a loaded machine ran past the test's time.
  await waitForElementToBeRemoved(() => screen.queryByText(said));
  await waitFor(() =>
    expect(
      kept(calls).filter((call) => call.path.endsWith("/versions")).length,
    ).toBeGreaterThanOrEqual(2),
  );
});

it("HIS-01: the versions are listed under their day: today, yesterday, then each day by its date", async () => {
  installApi({
    "GET /api/v1/boards/{id}/versions": () => ({
      data: success([
        aVersion({ id: "00000000-0000-4000-8000-0000000000e1", name: "Ce matin", kind: "named" }),
        aVersion({
          id: "00000000-0000-4000-8000-0000000000e2",
          name: "La veille",
          kind: "named",
          createdAt: "2026-12-08T16:30:00.000Z",
        }),
        aVersion({
          id: "00000000-0000-4000-8000-0000000000e3",
          name: "Fin novembre",
          kind: "named",
          createdAt: "2026-11-27T09:15:00.000Z",
        }),
        aVersion({
          id: "00000000-0000-4000-8000-0000000000e4",
          name: "Fin novembre, plus tôt",
          kind: "named",
          createdAt: "2026-11-27T08:00:00.000Z",
        }),
      ]),
    }),
  });
  renderWithProviders(
    <VersionsPanel
      board={{ id: BOARD, myAccess: "view", pass: null }}
      viewing={null}
      onView={() => {}}
      onClose={() => {}}
    />,
    {
      queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
      now: new Date("2026-12-09T12:00:00.000Z"),
    },
  );
  const today = await screen.findByRole("region", {
    name: t("boards.board.versions.days.today"),
  });
  expect(
    within(today)
      .getAllByRole("button")
      .map((row) => row.textContent),
  ).toEqual([expect.stringContaining("Ce matin")]);
  const yesterday = screen.getByRole("region", { name: t("boards.board.versions.days.yesterday") });
  // An older day's version says its hour, the day being named above it.
  expect(within(yesterday).getByRole("button").textContent).toContain("4:30 PM");
  const older = screen.getByRole("region", { name: "Friday, November 27" });
  expect(within(older).getAllByRole("button")).toHaveLength(2);
});
