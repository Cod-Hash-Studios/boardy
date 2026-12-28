import { expect, it } from "bun:test";
import type { LandingDTO, OnboardingDTO } from "@app/types/modules/access/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Onboarding } from "@/modules/auth/components/onboarding";
import { installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const POMELO = "00000000-0000-4000-8000-000000000001";
const INVITATION = "00000000-0000-4000-8000-0000000000a1";

const ALONE: OnboardingDTO = {
  form: "name",
  email: "nathaniel@test.dev",
  name: "",
  share: null,
  invitation: null,
};

function render(onboarding: OnboardingDTO, landing: LandingDTO) {
  const calls = installApi({
    "GET /api/v1/onboarding": () => ({ data: success(onboarding) }),
    "POST /api/v1/onboarding": () => ({ data: success(landing) }),
  });
  // The landing loads as a whole document (onboarding.tsx, `go`): what it was asked to load.
  const loaded: string[] = [];
  const rendered = renderWithProviders(<Onboarding load={(path) => loaded.push(path)} />, {
    queryClient: signedInCache(),
  });
  return { ...rendered, calls, loaded };
}

const field = (label: string) => screen.findByLabelText(label);

it("STA-01: who was invited nowhere is sent to the page that asks what they make", async () => {
  const { calls, loaded } = render({ ...ALONE, form: "maker" }, { kind: "nothing-open", id: null });
  await waitFor(() => expect(loaded).toEqual(["/welcome"]));
  expect(screen.queryByLabelText(t("auth.onboarding.name"))).toBeNull();
  expect(calls.some((call) => call.route === "POST /api/v1/onboarding")).toBe(false);
});

it("ONB-02: a name under 2 characters is refused under its field, and nothing is sent", async () => {
  const { calls } = render(ALONE, { kind: "organization", id: POMELO });
  await userEvent.type(await field(t("auth.onboarding.name")), "N");
  await userEvent.click(screen.getByRole("button", { name: t("auth.onboarding.alone.submit") }));
  expect(await screen.findByText(t("auth.onboarding.nameLength"))).not.toBeNull();
  expect(calls.some((call) => call.route === "POST /api/v1/onboarding")).toBe(false);
});

it("ONB-04: the provider's name fills the field, which the person may change", async () => {
  render({ ...ALONE, name: "Nathaniel Gordon" }, { kind: "organization", id: POMELO });
  const name = (await field(t("auth.onboarding.name"))) as HTMLInputElement;
  expect(name.value).toBe("Nathaniel Gordon");
});

it("ONB-03: a guest is told who shared what and what they may do, and asked their name alone", async () => {
  const { calls, loaded } = render(
    {
      ...ALONE,
      form: "share",
      share: {
        by: "Nathaniel",
        target: { kind: "project", id: POMELO, name: "Pomelo" },
        access: "comment",
      },
    },
    { kind: "project", id: POMELO },
  );
  expect(
    await screen.findByRole("heading", {
      name: t("auth.onboarding.share.title", { by: "Nathaniel", kind: "project", name: "Pomelo" }),
    }),
  ).not.toBeNull();
  expect(screen.getByText(/You can view and comment on it\./)).not.toBeNull();
  await userEvent.type(await field(t("auth.onboarding.name")), "Camille");
  await userEvent.click(
    screen.getByRole("button", { name: t("auth.onboarding.share.submit", { name: "Pomelo" }) }),
  );
  await waitFor(() => expect(loaded.length).toBeGreaterThan(0));
  const posted = calls.filter((call) => call.route === "POST /api/v1/onboarding");
  expect(posted.map((call) => call.body)).toEqual([{ name: "Camille" }]);
});

it("ONB-06: an invitation names its organization, and its button opens the invitation's page", async () => {
  const { loaded } = render(
    {
      ...ALONE,
      form: "invitation",
      invitation: { id: INVITATION, by: "Nathaniel", organization: "Cod'Hash" },
    },
    { kind: "invitation", id: INVITATION },
  );
  await userEvent.type(await field(t("auth.onboarding.name")), "Julian");
  await userEvent.click(
    screen.getByRole("button", { name: t("auth.onboarding.invitation.submit") }),
  );
  await waitFor(() => expect(loaded).toEqual([`/invitations/${INVITATION}`]));
});

it("ONB-08: a share withdrawn before the name is sent leads to the page that says nothing is open", async () => {
  const { loaded } = render(
    {
      ...ALONE,
      form: "share",
      share: {
        by: "Nathaniel",
        target: { kind: "board", id: POMELO, name: "Maquettes app" },
        access: "view",
      },
    },
    { kind: "nothing-open", id: null },
  );
  await userEvent.type(await field(t("auth.onboarding.name")), "Camille");
  await userEvent.click(
    screen.getByRole("button", {
      name: t("auth.onboarding.share.submit", { name: "Maquettes app" }),
    }),
  );
  await waitFor(() => expect(loaded).toEqual(["/nothing-open"]));
});

it("ONB-07: names the address signed in with, beside a way out", async () => {
  render(ALONE, { kind: "organization", id: POMELO });
  expect(
    await screen.findByText(t("auth.onboarding.signedInAs", { email: "nathaniel@test.dev" }), {
      exact: false,
    }),
  ).not.toBeNull();
  expect(screen.getByRole("button", { name: t("auth.onboarding.notYou") })).not.toBeNull();
});
