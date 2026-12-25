import { MINTED_SECRET_MIN_LENGTH, placeholder, weakSecret } from "@app/utils/secrets";
import { z } from "zod";

/**
 * The environment's secret kinds, each held to its rule. Separate from
 * `./env.ts`, so a module's `env.ts` can declare secrets without importing
 * what assembles it (decision 0025).
 */

const SECRETS = { minted: new WeakSet<z.ZodType>(), vendor: new WeakSet<z.ZodType>() };
export type SecretKind = keyof typeof SECRETS;

export function isSecretOf(kind: SecretKind, type: z.ZodType): boolean {
  return SECRETS[kind].has(type);
}

/**
 * A secret we mint and hand a vendor: at least 32 characters, and in
 * production 64 random characters, no placeholder.
 */
export function mintedSecret() {
  const type = z.string().min(MINTED_SECRET_MIN_LENGTH).optional();
  SECRETS.minted.add(type);
  return type;
}

/** In bytes, as the scheme bounds it. */
const STANDARD_WEBHOOK_KEY_BYTES = { min: 24, max: 64 };

/**
 * A secret a vendor issues to sign its callbacks, in its scheme's form, and
 * no placeholder in production. Its length is the vendor's, not ours to raise.
 */
export function vendorSecret(scheme: "standard-webhooks") {
  const type = z
    .string()
    .min(1)
    .refine(
      (value) => {
        if (scheme !== "standard-webhooks") return true;
        const match = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(value);
        const bytes = match?.[1] ? Buffer.from(match[1], "base64").byteLength : 0;
        return (
          match?.[1] !== undefined &&
          match[1].length % 4 === 0 &&
          bytes >= STANDARD_WEBHOOK_KEY_BYTES.min &&
          bytes <= STANDARD_WEBHOOK_KEY_BYTES.max
        );
      },
      { message: "a Standard Webhooks secret is whsec_ and a base64 key of 24 to 64 bytes" },
    )
    .optional();
  SECRETS.vendor.add(type);
  return type;
}

/**
 * What production refuses in a secret, or `null`. A function of its own, so
 * its test holds even when the schema declares no vendor secret.
 */
export function productionSecretProblem(
  kind: SecretKind,
  name: string,
  value: unknown,
): string | null {
  if (typeof value !== "string") return null;
  if (kind === "minted")
    return weakSecret(value)
      ? `${name} must be 64+ random chars in production (openssl rand -base64 64).`
      : null;
  return placeholder(value) ? `${name} is a placeholder: set the secret the vendor issued.` : null;
}
