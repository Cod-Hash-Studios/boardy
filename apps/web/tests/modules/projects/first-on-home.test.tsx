import { expect, it } from "bun:test";
import { projectKeys } from "@app/data/modules/projects/keys";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Home } from "@/app/[locale]/(app)/dashboard/_components/home";
import { installApi, success } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const me = profile({ activeOrganizationId: ORGANIZATION_A });
const POMELO: ProjectDTO = {
  id: "00000000-0000-4000-8000-0000000000c1",
  name: "Pomelo",
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 0, people: 1, agents: 0 },
  myAccess: "edit",
  revision: 1,
};

it("PRJ-01: a first folder named on the home opens, though the list that holds it is read again first", async () => {
  answerFetch(async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname.endsWith("/get-full-organization"))
      return Response.json(fullOrganization(ORGANIZATION_A, "Cod'Hash", me));
    if (pathname.endsWith("/list-user-invitations")) return Response.json([]);
    return Response.json({ message: "Not found" }, { status: 404 });
  });
  const made: ProjectDTO[] = [];
  const queryClient = signedInCache(me);
  installApi({
    "GET /api/v1/projects": () => ({ data: success([...made]) }),
    "GET /api/v1/recent-boards": () => ({ data: success([]) }),
    // The live events say the project is there before the write itself is answered.
    "POST /api/v1/projects": async () => {
      made.push(POMELO);
      await act(() => queryClient.refetchQueries({ queryKey: projectKeys.all }));
      return { data: success(POMELO) };
    },
  });
  const { router } = renderWithProviders(<Home shelf={[]} />, { queryClient });
  await userEvent.click(await screen.findByRole("button", { name: t("projects.first.open") }));
  await userEvent.type(
    await screen.findByLabelText(t("projects.first.nameLabel")),
    "Pomelo{Enter}",
  );
  await waitFor(() => expect(router.some(({ method }) => method === "push")).toBe(true));
});
