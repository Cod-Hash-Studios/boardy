import { describe, expect, it } from "bun:test";
import { signingSecrets } from "../../../../src/common/signatures";
import { claimsOf, roomKey } from "../../../../src/modules/live/key";

/** A room's key across a rotation of the auth secret. */

const OLD = "o".repeat(64);
const NEW = "n".repeat(64);
const claims = {
  connection: "c1",
  boardId: "b1",
  organizationId: "o1",
  userId: "u1",
  expiresAt: 2_000,
};

describe("a room's key", () => {
  it("signs with the rotation's first secret, the plain one when there is none", () => {
    expect(signingSecrets({ BETTER_AUTH_SECRET: OLD })).toEqual([OLD]);
    expect(
      signingSecrets({ BETTER_AUTH_SECRET: OLD, betterAuthSecrets: [{ value: NEW }] }),
    ).toEqual([NEW, OLD]);
  });

  it("holds when signed just before a rotation, and is refused once its secret is retired or it expired", () => {
    const before = roomKey(claims, OLD);
    expect(claimsOf(before, [NEW, OLD], 1_000)).toEqual(claims);
    expect(claimsOf(before, [NEW], 1_000)).toBeNull();
    expect(claimsOf(roomKey(claims, NEW), [NEW, OLD], 1_000)).toEqual(claims);
    expect(claimsOf(before, [OLD], 2_000)).toBeNull();
  });
});
