import { expect, it } from "bun:test";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConnectAgent } from "@/app/[locale]/(connect)/oauth/authorize/_components/connect-agent";
import { ShownOrganizationProvider } from "@/components/shown-organization";
import type { ConnectorRequest } from "@/modules/agents/components/connector-consent";
import { type ApiAnswers, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, ORGANIZATION_B, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const POMELO = "00000000-0000-4000-8000-0000000000c1";
const BACK = "https://claude.ai/api/mcp/auth_callback";
/** A client id as the API signs one: its payload read here, its MAC the API's to check (`refused`). */
const clientFor = (back: string) =>
  `${btoa(JSON.stringify({ name: "Claude", redirectUris: [back] }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")}.mac`;
const CLIENT = clientFor(BACK);

const project = (overrides: Partial<ProjectDTO>): ProjectDTO => ({
  id: POMELO,
  name: "Pomelo",
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 2, people: 3, agents: 0 },
  myAccess: "edit",
  revision: 1,
  ...overrides,
});

const request = (over: Partial<ConnectorRequest> = {}): ConnectorRequest => ({
  clientId: CLIENT,
  redirectUri: BACK,
  codeChallenge: "c".repeat(43),
  state: "s-1",
  supported: true,
  ...over,
});

const AGENCY = { id: ORGANIZATION_A, name: "Agence" };
const CLIENT_COMPANY = { id: ORGANIZATION_B, name: "Cliente" };

/** The page as its layout shows it: in the organization the session holds. */
function open(
  asked: ConnectorRequest,
  leave: (to: string) => void = () => {},
  organizations = [AGENCY],
) {
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  queryClient.setQueryData<unknown>(organizationsKeys.list(), organizations);
  return renderWithProviders(
    <ShownOrganizationProvider organizationId={ORGANIZATION_A}>
      <ConnectAgent request={asked} leave={leave} />
    </ShownOrganizationProvider>,
    { queryClient, pathname: "/fr/oauth/authorize" },
  );
}

function consent(
  asked: ConnectorRequest,
  redirectTo: string | null = `${BACK}?code=abc&state=s-1`,
  /** What the API says of the client: its registered name, or that it knows none such. */
  client: ReturnType<NonNullable<ApiAnswers["GET /api/v1/connector-client"]>> = {
    data: success({ name: "Claude" }),
  },
  organizations?: (typeof AGENCY)[],
) {
  const left: string[] = [];
  const calls = installApi({
    "GET /api/v1/projects": () => ({
      data: success([project({})]),
    }),
    "GET /api/v1/projects/{id}/boards": () => ({ data: success([] as BoardCardDTO[]) }),
    "GET /api/v1/connector-client": () => client,
    "POST /api/v1/agent-links/grants": () => ({ data: success({ redirectTo }) }),
  });
  open(asked, (to) => left.push(to), organizations);
  return { left, calls };
}

it("AGT-03: who asks and where the browser goes back to are said; agreed to, the choices are sent and the browser leaves for the client's address", async () => {
  const { left, calls } = consent(request());
  expect(
    await screen.findByRole("heading", { name: t("agents.consent.title", { client: "Claude" }) }),
  ).not.toBeNull();
  expect(screen.getByText(t("agents.consent.back", { host: "claude.ai" }))).not.toBeNull();
  // One press agrees: the whole account, with a new link's capabilities, no project to tick.
  expect(screen.queryByRole("checkbox", { name: "Pomelo" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: t("agents.consent.submit") }));
  await waitFor(() => expect(left).toEqual([`${BACK}?code=abc&state=s-1`]));
  const sent = calls.find((call) => call.route === "POST /api/v1/agent-links/grants");
  expect(sent?.body).toMatchObject({
    clientId: CLIENT,
    redirectUri: BACK,
    codeChallenge: "c".repeat(43),
    state: "s-1",
    name: t("agents.consent.defaultName", { client: "Claude" }),
    whole: true,
    scope: [],
  });
  expect(sent?.headers?.["Idempotency-Key"]).toBeString();
});

it("AGT-03: refused, the browser goes back with the refusal and the client's state, nothing sent", async () => {
  const { left, calls } = consent(request());
  await userEvent.click(await screen.findByRole("button", { name: t("agents.consent.refuse") }));
  expect(left).toEqual([`${BACK}?error=access_denied&state=s-1`]);
  expect(calls.filter((call) => call.route === "POST /api/v1/agent-links/grants")).toEqual([]);
});

it("AGT-03: a request that names no client, another address than its own, or no S256 challenge is said so, with nothing to agree to", () => {
  for (const asked of [
    request({ clientId: "not-a-client" }),
    request({ redirectUri: "https://evil.example/callback" }),
    request({ supported: false }),
    // A forged client carries its own address: one no client may register, or none at all.
    request({ clientId: clientFor("claude"), redirectUri: "claude" }),
    request({ clientId: clientFor("javascript:alert(1)"), redirectUri: "javascript:alert(1)" }),
  ]) {
    const { unmount } = open(asked);
    expect(screen.getByText(t("agents.consent.invalid.title"))).not.toBeNull();
    expect(screen.queryByRole("button", { name: t("agents.consent.submit") })).toBeNull();
    unmount();
  }
});

it("AGT-03: a client whose signature or address the API refuses is shown under no name, with no way to leave", async () => {
  const { left } = consent(request(), null, {
    error: { message: "refused", status: 400, code: "CONNECTOR_CLIENT_INVALID" },
  });
  // Nothing of it before the API answered.
  expect(screen.queryByText(t("agents.consent.title", { client: "Claude" }))).toBeNull();
  expect(screen.queryByRole("button", { name: t("agents.consent.refuse") })).toBeNull();
  expect(await screen.findByText(t("agents.consent.invalid.title"))).not.toBeNull();
  expect(screen.queryByText(t("agents.consent.title", { client: "Claude" }))).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(left).toEqual([]);
});

it("AGT-03: an agreement already given holds no code to leave with, and says so", async () => {
  const { left } = consent(request(), null);
  await userEvent.click(await screen.findByRole("button", { name: t("agents.consent.submit") }));
  expect(await screen.findByText(t("agents.consent.used"))).not.toBeNull();
  expect(left).toEqual([]);
});

it("AGT-03: a person of several organizations is told which one the agent is let in, and may choose another", async () => {
  const { calls } = consent(request(), undefined, undefined, [AGENCY, CLIENT_COMPANY]);
  // The one the session holds, said before anything is agreed to.
  const choice = await screen.findByRole("combobox", { name: t("organizations.choice.label") });
  expect(choice.textContent).toBe("Agence");
  await userEvent.click(choice);
  await userEvent.click(await screen.findByRole("option", { name: "Cliente" }));
  expect(choice.textContent).toBe("Cliente");
  await userEvent.click(screen.getByRole("button", { name: t("agents.consent.submit") }));
  const grant = () => calls.find((call) => call.route === "POST /api/v1/agent-links/grants");
  await waitFor(() => expect(grant()?.organization).toBe(ORGANIZATION_B));
});

it("AGT-03: a person of one organization is asked nothing of it", async () => {
  consent(request());
  expect(await screen.findByRole("button", { name: t("agents.consent.submit") })).not.toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});
