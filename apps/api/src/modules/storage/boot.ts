import { log } from "../../common/logger";
import { type Deployment, deploymentNeeds } from "../../common/requirements";
import { env } from "../../config/env";
import { STORAGE_RULES, type StorageRule } from "./rules";

/** Each a parameter, so its test can plant a mistake. */
export interface StorageInputs extends Deployment {
  rules: Record<string, StorageRule>;
  configured: boolean;
}

/**
 * A `required` purpose without a store refuses the boot. Any other is warned of and fails
 * `unavailable`, so a product that stores nothing deploys without a bucket.
 */
export function storageProblems(inputs: StorageInputs): { refused: string[]; warned: string[] } {
  return deploymentNeeds(
    Object.entries(inputs.rules).map(([purpose, rule]) => ({
      feature: `${purpose} needs an object store, and STORAGE_* configures none`,
      required: rule.required === true,
      configured: inputs.configured,
    })),
    inputs,
  );
}

/** Called by `registerModuleHooks()` in both processes. */
export function checkStorage(): void {
  const { refused, warned } = storageProblems({
    rules: STORAGE_RULES,
    configured: env.storage !== null,
    production: env.isProduction,
    loopbackOnly: env.E2E_LOOPBACK_ONLY,
  });
  if (warned.length > 0)
    log.warn("objects without a store fail every transfer", { purposes: warned });
  if (refused.length > 0)
    throw new Error(`The object store is refused:\n${refused.map((p) => `  • ${p}`).join("\n")}`);
}
