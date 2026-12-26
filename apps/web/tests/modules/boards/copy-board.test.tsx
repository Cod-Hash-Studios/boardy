import { expect, it } from "bun:test";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CopyBoard } from "@/modules/boards/components/copy-board";
import { useFullOrganization } from "@/stores/full-organization";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, ORGANIZATION_B, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const PROJECT = "00000000-0000-4000-8000-0000000000c1";
const ELSEWHERE = "00000000-0000-4000-8000-0000000000c2";
const COPY = "00000000-0000-4000-8000-0000000000b2";
const board: BoardCardDTO = {
  id: "00000000-0000-4000-8000-0000000000b1",
  name: "Maquettes app",
  preview: { w: 0, h: 0, nodes: [] },
  previewUrl: null,
  figures: { pages: 1, screens: 0, people: 1 },
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  myAccess: "edit",
  revision: 1,
};

it("BRD-47: a copy made in another organization is opened from its confirmation", async () => {
  const calls = installApi({
    "GET /api/v1/boards/{id}/copy-destinations": () => ({
      data: success([
        {
          organization: { id: ORGANIZATION_A, name: "Acme" },
          projects: [{ id: PROJECT, name: "Pomelo" }],
        },
        {
          organization: { id: ORGANIZATION_B, name: "Beta" },
          projects: [{ id: ELSEWHERE, name: "Dovetail" }],
        },
      ]),
    }),
    "POST /api/v1/boards/{id}/copies": () => ({
      data: success({
        id: COPY,
        organizationId: ORGANIZATION_B,
        projectId: ELSEWHERE,
        name: "Maquettes app (copie)",
        pages: 1,
        screens: 0,
      }),
    }),
  });
  const { router } = renderWithProviders(
    <CopyBoard board={board} projectId={ELSEWHERE} open onDone={() => {}} />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );

  await userEvent.click(await screen.findByRole("button", { name: t("boards.grid.copy.submit") }));
  await userEvent.click(await screen.findByRole("button", { name: t("boards.grid.copy.open") }));

  const copied = calls.find((call) => call.route === "POST /api/v1/boards/{id}/copies");
  expect(copied?.body).toMatchObject({ projectId: ELSEWHERE, organizationId: ORGANIZATION_B });
  await waitFor(() => expect(router).toEqual([{ method: "push", href: `/fr/tableaux/${COPY}` }]));
});

it("MEM-15: a copy into a full organization gives its place to that organization's window", async () => {
  installApi({
    "GET /api/v1/boards/{id}/copy-destinations": () => ({
      data: success([
        {
          organization: { id: ORGANIZATION_B, name: "Beta" },
          projects: [{ id: ELSEWHERE, name: "Dovetail" }],
        },
      ]),
    }),
    "POST /api/v1/boards/{id}/copies": () => ({
      error: { status: 403, code: "ORGANIZATION_BOUNDS_REACHED", message: "full" },
    }),
  });
  let left = 0;
  renderWithProviders(
    <CopyBoard board={board} projectId={ELSEWHERE} open onDone={() => void left++} />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  await userEvent.click(await screen.findByRole("button", { name: t("boards.grid.copy.submit") }));
  await waitFor(() => expect(left).toBe(1));
  expect(useFullOrganization.getState().about).toEqual({ organizationId: ORGANIZATION_B });
  useFullOrganization.getState().reset();
});
