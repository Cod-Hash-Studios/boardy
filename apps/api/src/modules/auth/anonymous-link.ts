import type { ClientAddress } from "../../common/client-ip";
import { sqlstateOf } from "../../db/sqlstate";
import { afterCommit, withTransaction } from "../../db/tenant";
import type { IdTokenIdentity, IdTokenVendor } from "../../integrations/id-tokens";
import { grantedRole } from "./erasure";
import { recordSecurityEvent } from "./platform-events";
import {
  accountAt,
  accountHolding,
  insertSignInMethod,
  lockGuest,
  writeLinkedAddress,
} from "./queries";
import { authRefusal } from "./refusal";

/**
 * A guest's account becomes the person's (decision 0021) under the same `user.id`, so no row moves.
 * The account's row is locked, so a link by code and one by token never both land.
 */

/** The name Better Auth gives a guest, replaced by the identity's. */
const GUEST_NAME = "Anonymous";

const UNIQUE_VIOLATION = "23505";

/**
 * Replaces Better Auth's `/link-social`, which writes in two statements, keeps the placeholder address,
 * and needs `allowDifferentEmails` for every account.
 */
export async function linkIdentity(
  userId: string,
  vendor: IdTokenVendor,
  identity: IdTokenIdentity,
  clientAddress: ClientAddress | null,
): Promise<void> {
  if (!identity.emailVerified) {
    throw authRefusal("UNAUTHORIZED", "The address is not one the provider vouches for");
  }
  try {
    await withTransaction(async (tx) => {
      const guest = await lockGuest(userId, tx);
      if (!guest?.isAnonymous) throw authRefusal("CONFLICT", "This account is already linked");
      const holder = await accountHolding(vendor, identity.sub, tx);
      const addressed = await accountAt(identity.email, tx);
      if (holder || (addressed && addressed.id !== userId)) {
        throw authRefusal("ACCOUNT_EXISTS", "An account already uses this sign-in: sign in to it");
      }
      await insertSignInMethod({ userId, providerId: vendor, accountId: identity.sub }, tx);
      await writeLinkedAddress(
        userId,
        {
          email: identity.email,
          emailVerified: true,
          role: grantedRole(identity.email, true),
          ...(guest.name === GUEST_NAME && identity.name ? { name: identity.name } : {}),
        },
        tx,
      );
      afterCommit(() =>
        recordSecurityEvent("auth.account_linked", { userId, clientAddress, method: vendor }),
      );
    });
  } catch (error) {
    // A concurrent link of the same identity or address committed first.
    if (sqlstateOf(error) === UNIQUE_VIOLATION) {
      throw authRefusal("ACCOUNT_EXISTS", "An account already uses this sign-in: sign in to it");
    }
    throw error;
  }
}

/** Written under the account's lock before Better Auth writes the same address. Returns what its write adds. */
export async function linkAddress(
  userId: string,
  email: string,
): Promise<{ isAnonymous: false; role: string }> {
  const role = grantedRole(email, true);
  await withTransaction(async (tx) => {
    const guest = await lockGuest(userId, tx);
    if (!guest?.isAnonymous) throw authRefusal("CONFLICT", "This account is already linked");
    await writeLinkedAddress(userId, { email: email.toLowerCase(), emailVerified: true, role }, tx);
  });
  return { isAnonymous: false, role };
}
