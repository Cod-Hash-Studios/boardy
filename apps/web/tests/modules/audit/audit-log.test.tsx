import { expect, it } from "bun:test";
import type { CursorPageResponse } from "@app/types";
import type { AuditEntryDTO } from "@app/types/modules/audit/dto";
import { screen } from "@testing-library/react";
import { AuditLogCard } from "@/modules/audit/components/audit-log";
import { installApi } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

function entry(
  id: string,
  action: AuditEntryDTO["action"],
  metadata: Record<string, unknown>,
  actor: AuditEntryDTO["actor"] = { kind: "person", id: null, label: "Olive", impersonated: false },
): AuditEntryDTO {
  return {
    id: `00000000-0000-4000-8000-${id.replace(/\D/g, "").padStart(12, "0")}`,
    organizationId: "11111111-1111-4111-8111-111111111111",
    action,
    actor,
    targetType: "member",
    targetId: null,
    metadata: metadata as AuditEntryDTO["metadata"],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/** The literals are the product's copy, asserted as a person reads it. */
it("writes each entry in the reader's language, codes included", async () => {
  installApi({
    "GET /api/v1/audit": () => {
      const page: CursorPageResponse<AuditEntryDTO> = {
        data: [
          entry("e1", "member.invited", { email: "invitee@example.test", role: "editor" }),
          entry("e2", "member.role_changed", { from: "editor", to: "owner,admin" }),
          entry("e3", "organization.updated", { fields: ["name"] }),
        ],
        page: { nextCursor: null, limit: 20 },
      };
      return { data: page };
    },
  });
  renderWithProviders(<AuditLogCard />, { queryClient: signedInCache() });

  expect(await screen.findByText("invited invitee@example.test as editor")).toBeTruthy();
  expect(screen.queryByText("changed a role from editor to owner")).not.toBeNull();
  expect(screen.queryByText("changed the name of the organization")).not.toBeNull();
});

it("names each kind of actor as such", async () => {
  const metadata = { email: "invitee@example.test" };
  installApi({
    "GET /api/v1/audit": () => {
      const page: CursorPageResponse<AuditEntryDTO> = {
        data: [
          entry("e1", "member.invitation_cancelled", metadata, {
            kind: "person",
            id: null,
            label: "Olive",
            impersonated: true,
          }),
          entry("e2", "member.invitation_cancelled", metadata, {
            kind: "operator",
            id: null,
            label: "Oscar",
          }),
          entry("e3", "member.invitation_expired", metadata, { kind: "job", job: "cleanup" }),
          entry("e4", "member.invitation_cancelled", metadata, null),
          entry("e5", "member.invitation_cancelled", metadata, {
            kind: "person",
            id: null,
            label: null,
            impersonated: false,
          }),
        ],
        page: { nextCursor: null, limit: 20 },
      };
      return { data: page };
    },
  });
  renderWithProviders(<AuditLogCard />, { queryClient: signedInCache() });

  expect(await screen.findByText("A platform operator, as Olive,")).toBeTruthy();
  expect(screen.queryByText("Oscar, platform operator,")).not.toBeNull();
  expect(screen.queryByText("The daily cleanup")).not.toBeNull();
  expect(
    screen.queryByText("marked the invitation for invitee@example.test expired"),
  ).not.toBeNull();
  expect(screen.queryByText("Someone without an account")).not.toBeNull();
  expect(screen.queryByText("Deleted account")).not.toBeNull();
});
