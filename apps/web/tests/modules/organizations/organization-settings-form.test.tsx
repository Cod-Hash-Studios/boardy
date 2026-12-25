import { expect, it } from "bun:test";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrganizationSettingsForm } from "@/modules/organizations/components/organization-settings-form";
import { installApi } from "../../helpers/api";
import { ORGANIZATION_A } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

const named = (name: string, revision: number): OrganizationDTO => ({
  id: ORGANIZATION_A,
  name,
  slug: "acme",
  logo: null,
  revision,
});
const conflictTitle = () => screen.queryByText(t("common.conflict.title"), asWritten);

it("follows a rename made elsewhere, and asks once it lands under what the person typed", async () => {
  const { rerender } = renderWithProviders(
    <OrganizationSettingsForm organization={named("Acme", 1)} canManage />,
  );
  const field = screen.getByLabelText(t("organizations.settings.name")) as HTMLInputElement;
  expect(field.value).toBe("Acme");

  rerender(<OrganizationSettingsForm organization={named("Acme Corp", 2)} canManage />);
  await waitFor(() => expect(field.value).toBe("Acme Corp"));
  expect(conflictTitle()).toBeNull();

  await userEvent.clear(field);
  await userEvent.type(field, "Mine");
  rerender(<OrganizationSettingsForm organization={named("Acme Inc", 3)} canManage />);
  await waitFor(() => expect(conflictTitle()).not.toBeNull());
  expect(field.value).toBe("Mine");
});

it("renames at the revision it read, and says when another admin renamed it first", async () => {
  const calls = installApi({
    "PATCH /api/v1/organization": () => ({
      error: { status: 412, code: "REVISION_CHANGED", message: "Changed since revision 2" },
    }),
  });
  renderWithProviders(<OrganizationSettingsForm organization={named("Acme", 2)} canManage />);
  const field = screen.getByLabelText(t("organizations.settings.name"));
  await userEvent.clear(field);
  await userEvent.type(field, "Acme Group");
  await userEvent.click(screen.getByRole("button", { name: t("organizations.settings.save") }));

  await waitFor(() => expect(conflictTitle()).not.toBeNull());
  expect(calls.map(({ route, headers, body }) => ({ route, headers, body }))).toEqual([
    {
      route: "PATCH /api/v1/organization",
      headers: { "If-Match": '"2"' },
      body: { name: "Acme Group" },
    },
  ]);
  expect(screen.queryByText(t("common.errors.REVISION_CHANGED"), asWritten)).toBeNull();
});
