import { createHash } from "node:crypto";
import { LIMITS } from "@app/types";
import { sameInConstantTime } from "@app/utils/secrets";
import { MINUTE } from "@app/utils/time";
import { symmetricEncrypt } from "better-auth/crypto";
import { clientAddressOf } from "../../common/client-ip";
import { env } from "../../config/env";
import { membershipsOf } from "../organizations";
import { recordSecurityEvent } from "./platform-events";
import { reviewAccountAt } from "./queries";

/**
 * The app stores' review account: a reviewer signs in with a fixed code at an address no one receives mail at.
 * It opens only for the flagged account, alone in its organizations, until `REVIEW_ACCOUNT_UNTIL`.
 * It writes the code in Better Auth's own stored form (`sign-in-otp-<address>`, `<encrypted>:<attempts>`),
 * which a Better Auth upgrade may change.
 */

type DoorContext = {
  body?: unknown;
  path: string;
  headers?: Headers;
  context: {
    secretConfig: Parameters<typeof symmetricEncrypt>[0]["key"];
    internalAdapter: {
      deleteVerificationByIdentifier(identifier: string): Promise<unknown>;
      createVerificationValue(data: {
        identifier: string;
        value: string;
        expiresAt: Date;
      }): Promise<unknown>;
    };
  };
};

const digest = (value: string) => createHash("sha256").update(value).digest();

export function isReviewAddress(email: string, now = new Date()): boolean {
  const review = env.reviewAccount;
  return Boolean(review && now < review.until && email.toLowerCase() === review.email);
}

async function reviewAccountId(email: string): Promise<string | null> {
  const id = await reviewAccountAt(email);
  return id && (await membershipsOf(id)).alone ? id : null;
}

/** Otherwise does nothing, and Better Auth refuses the code as any wrong one. */
export async function openReviewDoor(ctx: DoorContext, now = new Date()): Promise<void> {
  const review = env.reviewAccount;
  const body = ctx.body as { email?: unknown; otp?: unknown } | undefined;
  if (!review || typeof body?.email !== "string" || typeof body.otp !== "string") return;
  if (!isReviewAddress(body.email, now)) return;
  if (!sameInConstantTime(digest(body.otp), digest(review.code))) return;
  const accountId = await reviewAccountId(review.email);
  if (!accountId) return;
  const identifier = `sign-in-otp-${review.email}`;
  await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier);
  const sealed = await symmetricEncrypt({ key: ctx.context.secretConfig, data: body.otp });
  await ctx.context.internalAdapter.createVerificationValue({
    identifier,
    value: `${sealed}:0`,
    expiresAt: new Date(now.getTime() + LIMITS.signInCodeMinutes * MINUTE),
  });
  recordSecurityEvent("auth.review_signed_in", {
    userId: accountId,
    clientAddress: clientAddressOf(ctx.headers),
    path: ctx.path,
  });
}
