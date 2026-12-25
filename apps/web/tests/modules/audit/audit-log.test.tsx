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

/** The literals are the product's copy, asserted as a French reader reads it. */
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

  expect(await screen.findByText("a invité invitee@example.test comme éditeur")).toBeTruthy();
  expect(screen.queryByText("a changé un rôle (éditeur → propriétaire)")).not.toBeNull();
  expect(screen.queryByText("a modifié le nom de l'organisation")).not.toBeNull();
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

  expect(await screen.findByText("Un opérateur de la plateforme, en tant que Olive,")).toBeTruthy();
  expect(screen.queryByText("Oscar, opérateur de la plateforme,")).not.toBeNull();
  expect(screen.queryByText("Le nettoyage quotidien")).not.toBeNull();
  expect(
    screen.queryByText("a marqué expirée l'invitation de invitee@example.test"),
  ).not.toBeNull();
  expect(screen.queryByText("Quelqu'un sans compte")).not.toBeNull();
  expect(screen.queryByText("Compte supprimé")).not.toBeNull();
});
