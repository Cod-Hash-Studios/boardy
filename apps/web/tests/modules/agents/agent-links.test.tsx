import { expect, it } from "bun:test";
import type { AgentLinkDTO, CreatedAgentLinkDTO } from "@app/types/modules/agents/dto";
import { NEW_LINK_CAPABILITIES } from "@app/types/modules/agents/enums";
import type { CreateAgentLinkInput } from "@app/types/modules/agents/inputs";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { publicEnv } from "@/config/env.public";
import { AgentLinks } from "@/modules/agents/components/agent-links";
import { type ApiAnswers, type ApiCall, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { expectFocusAfterRemoval } from "../../helpers/focus";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

/** The window linking opens in: the form, then the secret. */
const step = () => screen.findByRole("dialog");

const t = messageOf();

/** "Certains projets": the form opens on the whole account, and shows what to tick once asked. */
async function pickSome(dialog: HTMLElement) {
  const some = within(dialog).queryByRole("button", { name: t("agents.create.reach.some") });
  if (some && some.getAttribute("aria-pressed") !== "true") await userEvent.click(some);
}
const POMELO = "00000000-0000-4000-8000-0000000000c1";
const SHARED = "00000000-0000-4000-8000-0000000000c2";
const PARCOURS = "00000000-0000-4000-8000-0000000000e1";
const ACCUEIL = "00000000-0000-4000-8000-0000000000e2";
const LINK = "00000000-0000-4000-8000-0000000000a1";
const SECRET = `cb_${"x".repeat(43)}`;

const project = (overrides: Partial<ProjectDTO>): ProjectDTO => ({
  id: POMELO,
  name: "Pomelo",
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 2, people: 3, agents: 0 },
  myAccess: "edit",
  revision: 1,
  ...overrides,
});

const PROJECTS = [
  project({}),
  // A guest's: a board of it shared with them, never the project (PRJ-07).
  project({ id: SHARED, name: "Atelier", myAccess: null }),
];

const board = (id: string, name: string): BoardCardDTO => ({
  id,
  name,
  figures: { pages: 1, screens: 0, people: 1 },
  lastChangedAt: new Date().toISOString(),
  myAccess: "edit",
  preview: { w: 0, h: 0, nodes: [] },
  previewUrl: null,
  revision: 1,
});

const link = (overrides: Partial<AgentLinkDTO> = {}): AgentLinkDTO => ({
  id: LINK,
  kind: "folder",
  name: "Claude Code · MacBook de Nathaniel",
  capabilities: ["write_screens", "arrange", "manage", "comment", "delete"],
  scope: [{ kind: "project", id: POMELO, name: "Pomelo", projectId: POMELO }],
  whole: false,
  person: { id: "00000000-0000-4000-8000-0000000000f1", name: "Nathaniel" },
  isOwn: true,
  lastUsedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
  revision: 3,
  ...overrides,
});

/** A scope entry as the API names it: a project by its name, a board with its project. */
function named(kind: "project" | "board", id: string): AgentLinkDTO["scope"][number] {
  if (kind === "project")
    return { kind, id, name: PROJECTS.find((held) => held.id === id)?.name ?? "", projectId: id };
  return id === ACCUEIL
    ? { kind, id, name: "Accueil", projectId: SHARED }
    : { kind, id, name: "Parcours d'achat", projectId: POMELO };
}

let client: ReturnType<typeof signedInCache>;

function render(links: AgentLinkDTO[], answers: ApiAnswers = {}) {
  let current = links;
  const calls: ApiCall[] = installApi({
    "GET /api/v1/agent-links": () => ({ data: success(current) }),
    "GET /api/v1/projects": () => ({ data: success(PROJECTS) }),
    "GET /api/v1/projects/{id}/boards": (call) => ({
      data: success(
        call.path.includes(SHARED)
          ? [board(ACCUEIL, "Accueil")]
          : [board(PARCOURS, "Parcours d'achat")],
      ),
    }),
    "POST /api/v1/agent-links": (call) => {
      const input = call.body as CreateAgentLinkInput;
      const made: CreatedAgentLinkDTO = {
        ...link({
          kind: input.kind,
          name: input.name,
          scope: input.scope.map((entry) => named(entry.kind, entry.id)),
          ...(input.capabilities ? { capabilities: input.capabilities } : {}),
          lastUsedAt: null,
          revision: 1,
        }),
        secret: SECRET,
      };
      current = [made];
      return { data: success(made) };
    },
    "PATCH /api/v1/agent-links/{id}": (call) => {
      const changed = { ...current[0], ...(call.body as object), revision: 4 } as AgentLinkDTO;
      current = [changed];
      return { data: success(changed) };
    },
    "DELETE /api/v1/agent-links/{id}": () => {
      current = [];
      return { data: null };
    },
    ...answers,
  });
  client = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  renderWithProviders(<AgentLinks />, { queryClient: client });
  return calls;
}

/** The first agent of the list, pressed: what it may do opens under it. */
const openFirst = async () => {
  const [row] = await screen.findAllByRole("button", { name: /Linked folder|MCP connector/ });
  if (!row) throw new Error("no agent is linked");
  await userEvent.click(row);
  expect(row.getAttribute("aria-expanded")).toBe("true");
};

const sent = (calls: ApiCall[], route: ApiCall["route"]) =>
  calls.filter((call) => call.route === route);

it("AGT-01: none linked, three ways, a line and a button each, the account's own address first", async () => {
  render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.account.action") }),
  );
  const window = await screen.findByRole("dialog", { name: t("agents.connect.title") });
  expect(within(window).getByText(t("agents.connect.note"))).not.toBeNull();
  // The address is all a client that signs in by itself needs; no command with a hole in it, the
  // real one given once a link is made.
  expect(screen.getByText(`${publicEnv.appUrl}/api/mcp`)).not.toBeNull();
  expect(screen.queryByText(/DOMAINE|boardy relier/)).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Copy/ })).toHaveLength(1);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText(t("agents.ways.folder.title"))).not.toBeNull();
  expect(screen.getByText(t("agents.ways.connector.title"))).not.toBeNull();
  expect(screen.getByRole("button", { name: t("agents.ways.folder.action") })).not.toBeNull();
  expect(screen.getByRole("button", { name: t("agents.ways.connector.action") })).not.toBeNull();
  expect(screen.queryByRole("heading", { name: t("agents.linked.title") })).toBeNull();
});

it("AGT-02, AGT-10: a folder's link is made on the projects and boards ticked, its secret shown once beside the command", async () => {
  const calls = render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  await userEvent.type(
    within(dialog).getByLabelText(t("agents.create.nameLabel")),
    "Claude Code · MacBook",
  );
  await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Pomelo" }));
  await userEvent.click(within(dialog).getByRole("button", { name: t("agents.create.submit") }));

  await waitFor(() => expect(sent(calls, "POST /api/v1/agent-links")).toHaveLength(1));
  const [made] = sent(calls, "POST /api/v1/agent-links");
  expect(made?.body).toEqual({
    kind: "folder",
    name: "Claude Code · MacBook",
    whole: false,
    scope: [{ kind: "project", id: POMELO }],
    capabilities: [...NEW_LINK_CAPABILITIES],
  });
  expect(made?.headers?.["Idempotency-Key"]).toBeString();

  // The secret, once, and a command that never holds it (`agent-door.md`, §6.1).
  expect(await screen.findByText(SECRET)).not.toBeNull();
  // Lot 0's CLI runs from the repository, into a folder of its own.
  expect(screen.getByText(t("agents.secret.command"))).not.toBeNull();
  const command = await screen.findByText(
    `node packages/cli/src/main.ts relier ${PARCOURS} ~/boardy/${PARCOURS} --api ${publicEnv.appUrl}`,
  );
  expect(command.textContent).not.toContain(SECRET);
  await userEvent.click(screen.getByRole("button", { name: t("agents.secret.done") }));
  await waitFor(() => expect(screen.queryByText(SECRET)).toBeNull());

  expect(await screen.findByRole("heading", { name: t("agents.linked.title") })).not.toBeNull();
  expect(screen.getAllByText("Claude Code · MacBook").length).toBeGreaterThan(0);
});

it("AGT-03: a connector's link is made as a folder's is, its secret shown once beside its address and a command that never holds it", async () => {
  const calls = render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.connector.action") }),
  );
  const dialog = await step();
  await userEvent.type(within(dialog).getByLabelText(t("agents.create.nameLabel")), "Claude");
  // Left as it opens: on the whole account, the projects made later included, none to tick.
  expect(within(dialog).queryByRole("checkbox", { name: "Pomelo" })).toBeNull();
  await userEvent.click(within(dialog).getByRole("button", { name: t("agents.create.submit") }));
  await waitFor(() => expect(sent(calls, "POST /api/v1/agent-links")).toHaveLength(1));
  expect(sent(calls, "POST /api/v1/agent-links")[0]?.body).toMatchObject({
    kind: "connector",
    whole: true,
    scope: [],
    capabilities: [...NEW_LINK_CAPABILITIES],
  });
  expect(await screen.findByText(SECRET)).not.toBeNull();
  // Beside the secret, in its window: the address, once.
  expect(within(await step()).getAllByText(`${publicEnv.appUrl}/api/mcp`)).toHaveLength(1);
  const command = screen.getByText(/^claude mcp add --transport http boardy /);
  expect(command.textContent).toContain("$BOARDY_LIEN");
  expect(command.textContent).not.toContain(SECRET);
  // No folder's command here: the connector syncs no file.
  expect(screen.queryByText(t("agents.secret.command"))).toBeNull();
});

it("AGT-02, AGT-05: a link made without writing screens is made so in one request", async () => {
  const calls = render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  await userEvent.type(within(dialog).getByLabelText(t("agents.create.nameLabel")), "Codex");
  await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Pomelo" }));
  await userEvent.click(
    within(dialog).getByRole("checkbox", { name: t("agents.capabilities.write_screens.label") }),
  );
  await userEvent.click(within(dialog).getByRole("button", { name: t("agents.create.submit") }));
  expect(await screen.findByText(SECRET)).not.toBeNull();
  const [made] = sent(calls, "POST /api/v1/agent-links");
  expect((made?.body as CreateAgentLinkInput | undefined)?.capabilities).toEqual(
    NEW_LINK_CAPABILITIES.filter((capability) => capability !== "write_screens"),
  );
  expect(sent(calls, "PATCH /api/v1/agent-links/{id}")).toHaveLength(0);
});

/** A folder's link made through its dialog on the boxes named, its secret then shown. */
async function makeLink(ticked: string[]) {
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  await userEvent.type(within(dialog).getByLabelText(t("agents.create.nameLabel")), "Codex");
  for (const name of ticked)
    await userEvent.click(await within(dialog).findByRole("checkbox", { name }));
  await userEvent.click(within(dialog).getByRole("button", { name: t("agents.create.submit") }));
  expect(await screen.findByText(SECRET)).not.toBeNull();
}

const commandFor = (board: string) =>
  `node packages/cli/src/main.ts relier ${board} ~/boardy/${board} --api ${publicEnv.appUrl}`;

it("AGT-02: another board picked for the command names it and links it", async () => {
  render([]);
  await makeLink(["Pomelo", "Accueil"]);
  expect(await screen.findByText(commandFor(ACCUEIL))).not.toBeNull();
  await userEvent.click(screen.getByRole("combobox", { name: t("agents.secret.board") }));
  await userEvent.click(await screen.findByRole("option", { name: "Parcours d'achat" }));
  expect(await screen.findByText(commandFor(PARCOURS))).not.toBeNull();
  expect(screen.getByRole("combobox", { name: t("agents.secret.board") }).textContent).toContain(
    "Parcours d'achat",
  );
});

it("AGT-02: a project's boards that could not be read say so, with Retry", async () => {
  render([], {
    "GET /api/v1/projects/{id}/boards": (call) =>
      call.path.includes(POMELO)
        ? { error: { status: 503, code: "SERVICE_UNAVAILABLE", message: "down" } }
        : { data: success([board(ACCUEIL, "Accueil")]) },
  });
  await makeLink(["Pomelo"]);
  expect(
    await screen.findByText(t("agents.secret.boardsError", { name: "Pomelo" })),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: t("common.retry") })).not.toBeNull();
});

it("AGT-02: the secret, its dialog closed, is held nowhere in the cache", async () => {
  render([]);
  await makeLink(["Pomelo"]);
  await userEvent.click(screen.getByRole("button", { name: t("agents.secret.done") }));
  await waitFor(() => expect(screen.queryByText(SECRET)).toBeNull());
  await waitFor(() =>
    expect(
      JSON.stringify(
        client
          .getMutationCache()
          .getAll()
          .map((m) => m.state),
      ),
    ).not.toContain(SECRET),
  );
});

it("AGT-10: a guest's project, seen through a board shared, is never ticked whole", async () => {
  render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  expect(await within(dialog).findByRole("checkbox", { name: "Accueil" })).not.toBeNull();
  expect(within(dialog).queryByRole("checkbox", { name: "Atelier" })).toBeNull();
});

/** The sentence by its whole text: its non-breaking space before the colon defeats the default match. */
const boardsOnly = (_: string, element: Element | null) =>
  element?.tagName === "P" && element.textContent === t("agents.scope.boardsOnly");

it("AGT-10: a link narrowed to boards alone says its agent will send no image nor variables sheet; the whole project, nothing", async () => {
  render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  // A guest's board, the only way they have.
  await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Accueil" }));
  expect(within(dialog).queryByText(boardsOnly)).not.toBeNull();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Accueil" }));
  expect(within(dialog).queryByText(boardsOnly)).toBeNull();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Pomelo" }));
  expect(within(dialog).queryByText(boardsOnly)).toBeNull();
});

it("AGT-02: a link made with no project ticked is refused before it is sent", async () => {
  const calls = render([]);
  await userEvent.click(
    await screen.findByRole("button", { name: t("agents.ways.folder.action") }),
  );
  const dialog = await step();
  await pickSome(dialog);
  await userEvent.type(within(dialog).getByLabelText(t("agents.create.nameLabel")), "Codex");
  await userEvent.click(within(dialog).getByRole("button", { name: t("agents.create.submit") }));
  expect(await within(dialog).findByText(t("agents.scope.required"))).not.toBeNull();
  expect(sent(calls, "POST /api/v1/agent-links")).toHaveLength(0);
});

it("AGT-04: a linked agent shows how it is linked, when it last acted and what it may do", async () => {
  render([
    link(),
    link({
      id: "00000000-0000-4000-8000-0000000000a2",
      name: "Codex",
      capabilities: [],
      lastUsedAt: null,
    }),
  ]);
  expect(await screen.findByText(/Linked folder · active 2 minutes ago/)).not.toBeNull();
  expect(screen.getByText(t("agents.linked.canEdit"))).not.toBeNull();
  expect(
    screen.getByText(new RegExp(`Linked folder · ${t("agents.linked.never")}`)),
  ).not.toBeNull();
  expect(screen.getByText(t("agents.linked.canView"))).not.toBeNull();
  // What each may do waits to be asked.
  expect(screen.queryByRole("switch")).toBeNull();
  await openFirst();
  expect(
    await screen.findByText(t("agents.scope.wholeProject", { name: "Pomelo" }), { exact: false }),
  ).not.toBeNull();
});

it("AGT-04: a link's scope is named as the API answers it, no project's boards read for it", async () => {
  const calls = render([
    link({
      scope: [
        { kind: "project", id: SHARED, name: "Atelier", projectId: SHARED },
        { kind: "board", id: PARCOURS, name: "Parcours d'achat", projectId: POMELO },
      ],
    }),
  ]);
  await openFirst();
  expect(await screen.findByText(/Parcours d'achat/)).not.toBeNull();
  expect(
    screen.getByText(t("agents.scope.wholeProject", { name: "Atelier" }), { exact: false }),
  ).not.toBeNull();
  expect(sent(calls, "GET /api/v1/projects/{id}/boards")).toHaveLength(0);
});

it("AGT-04: a row is named by what it shows, the agent's name then its line (WCAG 2.5.3)", async () => {
  render([link()]);
  const row = await screen.findByRole("button", {
    name: /^Claude Code · MacBook de Nathaniel Linked folder/,
  });
  expect(row.getAttribute("aria-label")).toBeNull();
});

it("AGT-05: a capability turned off is sent at once against the link's revision; invite, off in a new link, is its person's to turn on", async () => {
  const calls = render([link()]);
  await openFirst();
  const write = await screen.findByRole("switch", {
    name: t("agents.capabilities.write_screens.label"),
  });
  expect(write.getAttribute("aria-checked")).toBe("true");
  // Every capability has its switch; `invite`, which a new link does not hold, is off.
  expect(screen.getAllByRole("switch")).toHaveLength(NEW_LINK_CAPABILITIES.length + 1);
  expect(
    screen
      .getByRole("switch", { name: t("agents.capabilities.invite.label") })
      .getAttribute("aria-checked"),
  ).toBe("false");
  await userEvent.click(write);
  await waitFor(() => expect(sent(calls, "PATCH /api/v1/agent-links/{id}")).toHaveLength(1));
  const [patch] = sent(calls, "PATCH /api/v1/agent-links/{id}");
  expect(patch?.body).toEqual({ capabilities: ["arrange", "manage", "comment", "delete"] });
  expect(patch?.headers?.["If-Match"]).toBe('"3"');
});

it("AGT-05: another's link, seen by an owner, shows its rights without changing them", async () => {
  render([
    link({ isOwn: false, person: { id: "00000000-0000-4000-8000-0000000000f2", name: "Julian" } }),
  ]);
  await openFirst();
  expect(
    await screen.findByText(t("agents.rights.notOwn", { name: "Julian" }), { exact: false }),
  ).not.toBeNull();
  const write = screen.getByRole("switch", { name: t("agents.capabilities.write_screens.label") });
  expect(write.getAttribute("aria-disabled")).toBe("true");
});

it("AGT-10: Changer ticks what the link opens, sent against its revision", async () => {
  const calls = render([link()]);
  await openFirst();
  await userEvent.click(await screen.findByRole("button", { name: t("agents.rights.change") }));
  const dialog = await step();
  await pickSome(dialog);
  await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Pomelo" }));
  await userEvent.click(
    await within(dialog).findByRole("button", {
      name: t("agents.scope.showBoards", { name: "Pomelo" }),
    }),
  );
  await userEvent.click(await within(dialog).findByRole("checkbox", { name: "Parcours d'achat" }));
  await userEvent.click(
    within(dialog).getByRole("button", { name: t("agents.scope.change.submit") }),
  );
  await waitFor(() => expect(sent(calls, "PATCH /api/v1/agent-links/{id}")).toHaveLength(1));
  const [patch] = sent(calls, "PATCH /api/v1/agent-links/{id}");
  expect(patch?.body).toEqual({ whole: false, scope: [{ kind: "board", id: PARCOURS }] });
  expect(patch?.headers?.["If-Match"]).toBe('"3"');
});

it("AGT-06: Retirer, in the row's menu, asks first, then withdraws the link, the focus kept in the list", async () => {
  const calls = render([link()]);
  const name = "Claude Code · MacBook de Nathaniel";
  // Never the page's most visible act: no button beside the row, its menu holds it.
  expect(screen.queryByRole("button", { name: t("agents.remove.action") })).toBeNull();
  await userEvent.click(
    await screen.findByRole("button", { name: t("common.table.actionsFor", { name }) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: t("agents.remove.action") }));
  const confirm = await screen.findByRole("alertdialog");
  expect(within(confirm).getByText(t("agents.remove.title", { name }), asWritten)).not.toBeNull();
  expect(sent(calls, "DELETE /api/v1/agent-links/{id}")).toHaveLength(0);
  await userEvent.click(within(confirm).getByRole("button", { name: t("agents.remove.action") }));
  await waitFor(() => expect(sent(calls, "DELETE /api/v1/agent-links/{id}")).toHaveLength(1));
  await expectFocusAfterRemoval();
});
