import { expect, it } from "bun:test";
import type { ShareDTO, SharesDTO } from "@app/types/modules/access/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarProvider } from "@/components/ui/sidebar";
import { ShareDialog } from "@/modules/access/components/share-dialog";
import { FirstProject } from "@/modules/projects/components/first-project";
import {
  type BoardsParts,
  ProjectHome,
  type ShareSheet,
} from "@/modules/projects/components/project-home";
import { ProjectsNav } from "@/modules/projects/components/projects-nav";
import { installApi, success } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

/** The home alone: what `boards` brings is another module's, drawn by the page. */
const NO_BOARDS: BoardsParts = { scope: (page) => page, search: null, create: null, grid: null };

const t = messageOf();
const POMELO = "00000000-0000-4000-8000-0000000000c1";
const me = profile({ activeOrganizationId: ORGANIZATION_A });

const pomelo: ProjectDTO = {
  id: POMELO,
  name: "Pomelo",
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 4, people: 3, agents: 1 },
  myAccess: "edit",
  revision: 1,
};

/** Better Auth's organization, the signed-in person holding `role` in it. */
function asRole(role: string) {
  answerFetch(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/get-full-organization")) {
      const organization = fullOrganization(ORGANIZATION_A, "Cod'Hash", me);
      const [person] = organization.members as { role: string }[];
      return Response.json({ ...organization, members: [{ ...person, role }] });
    }
    return Response.json({ message: "Not found" }, { status: 404 });
  });
}

const share = (overrides: Partial<ShareDTO> = {}): ShareDTO => ({
  id: "00000000-0000-4000-8000-0000000000d1",
  target: { kind: "project", id: POMELO, name: "Pomelo" },
  person: { name: "Camille", email: "camille@example.com", initials: "C" },
  access: "comment",
  pending: false,
  addsNothing: false,
  revision: 1,
  ...overrides,
});

/** The project as the API answers a write: what was sent over what it held, the image kept when none is. */
function written(project: ProjectDTO, body: unknown): ProjectDTO {
  const sent = body as { name?: string; logo?: { color: string; image?: string | null } };
  return {
    ...project,
    name: sent.name ?? project.name,
    logo: {
      color: sent.logo?.color ?? project.logo.color,
      image: sent.logo?.image === undefined ? project.logo.image : sent.logo.image,
    },
  };
}

function api(
  project: ProjectDTO = pomelo,
  shares: SharesDTO = { members: { count: 3 }, guests: [] },
) {
  return installApi({
    "GET /api/v1/projects": () => ({ data: success([project]) }),
    "GET /api/v1/projects/{id}": () => ({ data: success(project) }),
    "POST /api/v1/projects": (call) => ({ data: success(written(pomelo, call.body)) }),
    "PATCH /api/v1/projects/{id}": (call) => ({
      data: success({ ...written(project, call.body), revision: project.revision + 1 }),
    }),
    "GET /api/v1/projects/{id}/shares": () => ({ data: success(shares) }),
    "POST /api/v1/shares": (call) => ({
      data: success(
        share({
          person: { name: "Julian", email: (call.body as { email: string }).email, initials: "J" },
          addsNothing: true,
        }),
      ),
    }),
  });
}

const cache = () => signedInCache(me);
const sheet = (props: ShareSheet) => <ShareDialog {...props} organizationName="Cod'Hash" />;

it("PRJ-01, PRJ-02: the empty home makes the first project from its name and Enter, then opens it", async () => {
  asRole("owner");
  const calls = api();
  const { router } = renderWithProviders(<FirstProject canCreate />, { queryClient: cache() });
  await userEvent.click(await screen.findByRole("button", { name: t("projects.first.open") }));
  await userEvent.type(
    await screen.findByLabelText(t("projects.first.nameLabel")),
    "Pomelo{Enter}",
  );
  await waitFor(() => expect(router.some((call) => call.method === "push")).toBe(true));
  const made = calls.find((call) => call.route === "POST /api/v1/projects");
  expect(made?.body).toEqual({ name: "Pomelo", logo: { color: "#ff7a45" } });
});

it("PRJ-02: Nouveau projet makes a project from its name and a logo, then opens its home", async () => {
  asRole("owner");
  const calls = api({ ...pomelo, name: "Dovetail" });
  const { router } = renderWithProviders(
    <SidebarProvider>
      <ProjectsNav canCreate />
    </SidebarProvider>,
    { queryClient: cache() },
  );
  await userEvent.click(await screen.findByRole("button", { name: t("projects.newProject") }));
  await userEvent.type(await screen.findByLabelText(t("projects.nameLabel")), "Pomelo");
  await userEvent.click(screen.getByRole("radio", { name: t("common.color.violet") }));
  await userEvent.type(screen.getByLabelText(t("projects.logo.site")), "pomelo.app");
  await userEvent.click(screen.getByRole("button", { name: t("projects.create") }));
  await waitFor(() => expect(router.some((call) => call.method === "push")).toBe(true));
  const made = calls.find((call) => call.route === "POST /api/v1/projects");
  // The colour chosen, and the site whose icon the API reads for the logo.
  expect(made?.body).toEqual({ name: "Pomelo", logo: { color: "#5b3df5", site: "pomelo.app" } });
});

it("PRJ-02: a name under two characters is said under the field, and nothing is sent", async () => {
  asRole("owner");
  const calls = api();
  renderWithProviders(<FirstProject canCreate />, { queryClient: cache() });
  await userEvent.click(await screen.findByRole("button", { name: t("projects.first.open") }));
  await userEvent.type(await screen.findByLabelText(t("projects.first.nameLabel")), "P{Enter}");
  await waitFor(() =>
    expect(screen.getByLabelText(t("projects.first.nameLabel")).getAttribute("aria-invalid")).toBe(
      "true",
    ),
  );
  expect(calls.filter((call) => call.route === "POST /api/v1/projects")).toHaveLength(0);
});

it("PRJ-03: the logo clicked opens its dialog, and the change is sent against the revision read", async () => {
  asRole("owner");
  const calls = api();
  renderWithProviders(
    <ProjectHome projectId={POMELO} memberRole="owner" share={sheet} boards={() => NO_BOARDS} />,
    {
      queryClient: cache(),
    },
  );
  await userEvent.click(
    await screen.findByRole("button", { name: t("projects.changeLogo", { name: "Pomelo" }) }),
  );
  await userEvent.click(await screen.findByRole("radio", { name: t("common.color.blue") }));
  await userEvent.click(screen.getByRole("button", { name: t("projects.save") }));
  await waitFor(() =>
    expect(calls.some((call) => call.route === "PATCH /api/v1/projects/{id}")).toBe(true),
  );
  const patch = calls.find((call) => call.route === "PATCH /api/v1/projects/{id}");
  expect(patch?.body).toEqual({ name: "Pomelo", logo: { color: "#1971c2" } });
  const ifMatch = Object.entries(patch?.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "if-match",
  );
  expect(ifMatch?.[1]).toBe('"1"');
});

it("PRJ-06: a viewer has no Nouveau projet, no logo to change and no deletion", async () => {
  asRole("viewer");
  api({ ...pomelo, myAccess: "view" });
  renderWithProviders(
    <SidebarProvider>
      <ProjectsNav canCreate={false} />
      <FirstProject canCreate={false} />
      <ProjectHome projectId={POMELO} memberRole="viewer" share={sheet} boards={() => NO_BOARDS} />
    </SidebarProvider>,
    { queryClient: cache() },
  );
  expect(await screen.findByRole("heading", { name: "Pomelo" })).not.toBeNull();
  await screen.findByRole("link", { name: /Pomelo/ });
  expect(screen.queryByRole("button", { name: t("projects.newProject") })).toBeNull();
  expect(screen.queryByLabelText(t("projects.first.nameLabel"))).toBeNull();
  expect(screen.queryByText(t("projects.first.waiting"))).not.toBeNull();
  expect(
    screen.queryByRole("button", { name: t("projects.changeLogo", { name: "Pomelo" }) }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: t("common.table.actionsFor", { name: "Pomelo" }) }),
  ).toBeNull();
});

it("SHR-07: a guest with a share on the project has no way to share it either", async () => {
  asRole("guest");
  api({ ...pomelo, myAccess: "edit" });
  renderWithProviders(
    <ProjectHome projectId={POMELO} memberRole="guest" share={sheet} boards={() => NO_BOARDS} />,
    { queryClient: cache() },
  );
  expect(await screen.findByRole("heading", { name: "Pomelo" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("projects.share") })).toBeNull();
});

it("PRJ-07: a guest who sees the project through a board has no way to share it", async () => {
  asRole("guest");
  api({ ...pomelo, myAccess: null });
  renderWithProviders(
    <ProjectHome projectId={POMELO} memberRole="guest" share={sheet} boards={() => NO_BOARDS} />,
    {
      queryClient: cache(),
    },
  );
  expect(await screen.findByRole("heading", { name: "Pomelo" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("projects.share") })).toBeNull();
});

it("SHR-03: a text that is no address is said under the field, and nothing is sent", async () => {
  asRole("owner");
  const calls = api();
  renderWithProviders(
    <ShareDialog
      open
      onOpenChange={() => {}}
      target={{ kind: "project", id: POMELO, name: "Pomelo" }}
      mine="edit"
      canInvite
      organizationName="Cod'Hash"
    />,
    { queryClient: cache() },
  );
  const email = await screen.findByLabelText(t("access.share.emailLabel"));
  await userEvent.type(email, "camille@");
  await userEvent.click(screen.getByRole("button", { name: t("access.share.invite") }));
  await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
  expect(calls.filter((call) => call.route === "POST /api/v1/shares")).toHaveLength(0);
});

it("SHR-04: a share a member's role already covers says it adds nothing", async () => {
  asRole("owner");
  api();
  renderWithProviders(
    <ShareDialog
      open
      onOpenChange={() => {}}
      target={{ kind: "project", id: POMELO, name: "Pomelo" }}
      mine="edit"
      canInvite
      organizationName="Cod'Hash"
    />,
    { queryClient: cache() },
  );
  await userEvent.type(
    await screen.findByLabelText(t("access.share.emailLabel")),
    "julian@example.com",
  );
  await userEvent.click(screen.getByRole("button", { name: t("access.share.invite") }));
  expect(
    await screen.findByText(t("access.share.addsNothing", { name: "Julian" }), asWritten),
  ).not.toBeNull();
});

it("SHR-07: a viewer sees who has access, with no invitation and no menu", async () => {
  asRole("viewer");
  api(pomelo, { members: { count: 3 }, guests: [share()] });
  renderWithProviders(
    <ShareDialog
      open
      onOpenChange={() => {}}
      target={{ kind: "project", id: POMELO, name: "Pomelo" }}
      mine="view"
      canInvite={false}
      organizationName="Cod'Hash"
    />,
    { queryClient: cache() },
  );
  expect(await screen.findByText("Camille")).not.toBeNull();
  expect(screen.queryByLabelText(t("access.share.emailLabel"))).toBeNull();
  expect(
    screen.queryByRole("button", { name: t("common.table.actionsFor", { name: "Camille" }) }),
  ).toBeNull();
});
