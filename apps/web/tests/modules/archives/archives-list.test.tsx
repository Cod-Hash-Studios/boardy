import { expect, it } from "bun:test";
import type { CursorPageResponse } from "@app/types";
import type { ArchiveEntryDTO } from "@app/types/modules/archives/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArchivesList } from "@/modules/archives/components/archives-list";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const ENTRY = "00000000-0000-4000-8000-0000000000b1";

const entry: ArchiveEntryDTO = {
  id: ENTRY,
  kind: "screen",
  label: "Paiement 07",
  place: { kind: "board", name: "Maquettes app" },
  holds: null,
  deletedBy: { name: "Julian", agent: null },
  deletedAt: new Date().toISOString(),
  daysLeft: 29,
};

function render(entries: ArchiveEntryDTO[], canPurge: boolean) {
  const calls = installApi({
    "GET /api/v1/archives": () => {
      const page: CursorPageResponse<ArchiveEntryDTO> = {
        data: entries,
        page: { nextCursor: null, limit: 20 },
      };
      return { data: page };
    },
    "POST /api/v1/archives/{id}/restore": () => ({
      data: success({ restoredTo: { kind: "screen" as const, id: ENTRY } }),
    }),
  });
  renderWithProviders(<ArchivesList canPurge={canPurge} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  return calls;
}

const menuOf = (label: string) => t("common.table.actionsFor", { name: label });

it("ARC-01: says nothing waits in the archives", async () => {
  render([], true);
  expect(await screen.findByText(t("archives.empty.title"))).not.toBeNull();
});

it("ARC-06: says what each was, where and who deleted it, on one short line", async () => {
  render([entry], true);
  await screen.findByText("Paiement 07");
  const line = screen.queryByText(/Écran · Maquettes app · supprimé par Julian/);
  expect(line).not.toBeNull();
  // The time left is the tooltip's while it is far off.
  expect(screen.queryByText(t("archives.daysLeft", { days: 29 }))).toBeNull();
});

it("says the time left in the row once it presses, a week or less", async () => {
  render([{ ...entry, daysLeft: 3 }], true);
  await screen.findByText("Paiement 07");
  expect(screen.queryByText(t("archives.daysLeft", { days: 3 }))).not.toBeNull();
});

it("ARC-05: an editor restores, and has no menu holding the deletion for good", async () => {
  const calls = render([entry], false);
  await screen.findByText("Paiement 07");
  expect(screen.queryByRole("button", { name: menuOf("Paiement 07") })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: t("archives.restore") }));
  await waitFor(() =>
    expect(
      calls.filter((call) => call.route === "POST /api/v1/archives/{id}/restore"),
    ).toHaveLength(1),
  );
});

it("ARC-04: an owner finds the deletion for good in the row's menu, never beside Restaurer", async () => {
  render([entry], true);
  await screen.findByText("Paiement 07");
  expect(screen.queryByRole("button", { name: t("archives.purge") })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: menuOf("Paiement 07") }));
  expect(await screen.findByRole("menuitem", { name: t("archives.purge") })).not.toBeNull();
});
