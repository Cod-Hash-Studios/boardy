import { afterEach, expect, it } from "bun:test";
import { ShownOrganization } from "@app/data/hooks/shown-organization";
import { onlineManager } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { useState } from "react";
import {
  useDeleteOrganization,
  useInviteMember,
  useLeaveOrganization,
  useRemoveMember,
  useResendInvitation,
  useUpdateMemberRole,
} from "@/modules/organizations/hooks";
import { answerFetch } from "../../helpers/fetch";
import {
  ORGANIZATION_A,
  ORGANIZATION_B,
  profile,
  sentRequest,
  signedInCache,
} from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

/** Each act on an organization or its members, by the endpoint it asks. */
function useActs() {
  const invite = useInviteMember();
  const resend = useResendInvitation();
  const remove = useRemoveMember();
  const role = useUpdateMemberRole();
  const leave = useLeaveOrganization();
  const erase = useDeleteOrganization();
  return {
    "invite-member": () => invite.mutate({ email: "nouveau@exemple.test", role: "viewer" }),
    "invite-member (again)": () => resend.mutate({ email: "nouveau@exemple.test", role: "viewer" }),
    "remove-member": () => remove.mutate("member-1"),
    "update-member-role": () => role.mutate({ memberId: "member-1", role: "viewer" }),
    leave: () => leave.mutate(),
    delete: () => erase.mutate(),
  };
}
type Act = keyof ReturnType<typeof useActs>;

let acts: ReturnType<typeof useActs>;
let show: (organizationId: string | null) => void;

/** The settings, which stay as Back or Forward changes the organization their address names. */
function Settings() {
  const [shown, setShown] = useState<string | null>(ORGANIZATION_B);
  show = setShown;
  return (
    <ShownOrganization value={shown}>
      <Acts />
    </ShownOrganization>
  );
}
function Acts() {
  acts = useActs();
  return null;
}

afterEach(() => onlineManager.setOnline(true));

const EVERY: Act[] = [
  "invite-member",
  "invite-member (again)",
  "remove-member",
  "update-member-role",
  "leave",
  "delete",
];

function open() {
  const posted: { path: string; organizationId: unknown }[] = [];
  answerFetch(async (input, init) => {
    const { method, url, body } = sentRequest(input, init);
    if (method === "POST")
      posted.push({
        path: url.pathname.replace("/api/auth/organization/", ""),
        organizationId: (body as { organizationId?: unknown }).organizationId,
      });
    return Response.json({ id: "answered" });
  });
  renderWithProviders(<Settings />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  return posted;
}

it.each(EVERY)(
  "MEM-10: %s, made offline in one organization, is sent for that one however late, another shown since",
  async (name) => {
    const posted = open();
    act(() => onlineManager.setOnline(false));
    act(() => acts[name]());
    act(() => show(ORGANIZATION_A));
    expect(posted).toEqual([]);
    act(() => onlineManager.setOnline(true));
    await waitFor(() =>
      expect(posted).toEqual([{ path: name.split(" ")[0] ?? "", organizationId: ORGANIZATION_B }]),
    );
  },
);

it.each(EVERY)("MEM-10: %s is sent for none while the page shows none", async (name) => {
  const posted = open();
  act(() => show(null));
  await act(async () => acts[name]());
  expect(posted).toEqual([]);
});
