import { expect, it } from "bun:test";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuditLogCard } from "@/modules/audit/components/audit-log";
import {
  OrganizationGeneral,
  OrganizationMembers,
} from "@/modules/organizations/components/organization-sections";
import { installApi, kept, success } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import {
  fullOrganization,
  ORGANIZATION_A,
  ORGANIZATION_B,
  profile,
  type SentRequest,
  sentRequest,
  signedInCache,
} from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/** Better Auth's routes fall back to the session's active organization when a call names none. */
function answerWithSessionOn(active: string) {
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    sent.push(request);
    const named =
      request.url.searchParams.get("organizationId") ??
      (request.body as { organizationId?: string } | undefined)?.organizationId;
    const target = named ?? active;
    switch (request.url.pathname) {
      case "/api/auth/organization/get-full-organization":
        return Response.json(fullOrganization(target, target === ORGANIZATION_A ? "Acme" : "Beta"));
      case "/api/auth/organization/invite-member":
        return Response.json({ id: "invitation-1", organizationId: target, status: "pending" });
      default:
        return Response.json({ message: "Not found" }, { status: 404 });
    }
  });
  return sent;
}

function answerApi(user: UserProfileDTO) {
  const organization = {
    id: ORGANIZATION_A,
    name: "Acme",
    slug: "acme-slug",
    logo: null,
    revision: 1,
  };
  return installApi({
    "GET /api/v1/me": () => ({ data: success(user) }),
    "GET /api/v1/organization": () => ({ data: success(organization) }),
    "PATCH /api/v1/organization": (call) => ({
      data: success({ ...organization, name: (call.body as { name: string }).name, revision: 2 }),
    }),
    "GET /api/v1/audit": () => ({
      data: { ...success([]), page: { nextCursor: null, limit: 20 } },
    }),
  });
}

it("says the organization could not be read, and reads it again on Retry", async () => {
  let reads = 0;
  answerFetch(async () => {
    reads++;
    // The read and its one retry for a 5xx fail, then Retry's read succeeds.
    return reads <= 2
      ? Response.json({ message: "Unavailable" }, { status: 503 })
      : Response.json(fullOrganization(ORGANIZATION_A, "Acme"));
  });
  const user = profile({ activeOrganizationId: ORGANIZATION_A });
  answerApi(user);
  renderWithProviders(<OrganizationGeneral />, { queryClient: signedInCache(user) });

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(t("organizations.loadError"));
  // In `act()`: the read answers while the click is still being dispatched.
  await act(() => userEvent.click(within(alert).getByRole("button", { name: t("common.retry") })));
  const name = (await screen.findByLabelText(t("organizations.settings.name"))) as HTMLInputElement;
  expect(name.value).toBe("Acme");
});

it("reads and changes the organization the settings show, not the session's", async () => {
  const sent = answerWithSessionOn(ORGANIZATION_B);
  // This tab has not learnt of the switch.
  const user = profile({ activeOrganizationId: ORGANIZATION_A });
  // The rename goes to our API, whose client names the shown organization. Better Auth's calls do not.
  const calls = answerApi(user);
  renderWithProviders(
    <>
      <OrganizationGeneral />
      <OrganizationMembers />
    </>,
    { queryClient: signedInCache(user), shown: ORGANIZATION_A },
  );

  const name = (await screen.findByLabelText(t("organizations.settings.name"))) as HTMLInputElement;
  expect(name.value).toBe("Acme");

  await userEvent.clear(name);
  await userEvent.type(name, "Acme Renamed");
  await userEvent.click(screen.getByRole("button", { name: t("organizations.settings.save") }));
  expect(await screen.findByText(t("organizations.settings.saved"))).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: t("organizations.invite.submit") }));
  const dialog = within(await screen.findByRole("dialog"));
  await userEvent.type(
    dialog.getByLabelText(t("organizations.invite.emailLabel")),
    "colleague@example.test",
  );
  await userEvent.click(dialog.getByRole("button", { name: t("organizations.invite.submit") }));
  expect(
    await screen.findByText(t("organizations.invite.sent", { email: "colleague@example.test" })),
  ).toBeTruthy();

  const read = sent.find((r) => r.url.pathname.endsWith("/get-full-organization"));
  expect(read?.url.searchParams.get("organizationId")).toBe(ORGANIZATION_A);
  expect(
    calls.filter((call) => call.method === "PATCH").map(({ route, body }) => ({ route, body })),
  ).toEqual([{ route: "PATCH /api/v1/organization", body: { name: "Acme Renamed" } }]);
  await waitFor(() => {
    const invite = sent.find((r) => r.url.pathname.endsWith("/organization/invite-member"));
    expect(invite?.body).toMatchObject({ organizationId: ORGANIZATION_A });
  });
});

it("reads the audit log again after a change made in the settings", async () => {
  // The rename records an entry, which the log must show before its staleTime runs out.
  answerWithSessionOn(ORGANIZATION_A);
  const user = profile({ activeOrganizationId: ORGANIZATION_A });
  const calls = answerApi(user);
  const auditReads = () => kept(calls).filter((call) => call.path === "/api/v1/audit").length;
  renderWithProviders(
    <>
      <OrganizationGeneral />
      <AuditLogCard />
    </>,
    { queryClient: signedInCache(user) },
  );
  expect(await screen.findByText(t("audit.empty.title"))).toBeTruthy();
  expect(auditReads()).toBe(1);

  const name = screen.getByLabelText(t("organizations.settings.name"));
  await userEvent.clear(name);
  await userEvent.type(name, "Acme Renamed");
  await userEvent.click(screen.getByRole("button", { name: t("organizations.settings.save") }));

  expect(await screen.findByText(t("organizations.settings.saved"))).toBeTruthy();
  expect(auditReads()).toBe(2);
});
