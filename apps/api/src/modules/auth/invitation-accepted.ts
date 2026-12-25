import { defineHook } from "../../common/hooks";

/**
 * Called once Better Auth has accepted an invitation, its member row written. Declared here, filled by
 * `access`, which sits above `auth`: the shares waiting on the address open with it (decision 0027).
 */
export const invitationAcceptedHook =
  defineHook<
    (accepted: { organizationId: string; memberId: string; email: string }) => Promise<void>
  >("auth.invitationAccepted");
