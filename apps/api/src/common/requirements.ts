import { env } from "../config/env";

/** A feature a deployment may need configured, such as an object store. */
export interface DeploymentNeed {
  feature: string;
  /** The product cannot run without it: its boot is refused. */
  required: boolean;
  configured: boolean;
}

/** A deployment is production outside the end-to-end suite's loopback stack. */
export interface Deployment {
  production: boolean;
  /** The end-to-end suite's production stack, which reaches no vendor. */
  loopbackOnly: boolean;
}

const PROCESS: Deployment = { production: env.isProduction, loopbackOnly: env.E2E_LOOPBACK_ONLY };

/**
 * The one rule for missing configuration. In a deployment, a required need
 * refuses the boot and an optional one is warned of. Elsewhere nothing is said.
 */
export function deploymentNeeds(
  needs: readonly DeploymentNeed[],
  deployment: Deployment = PROCESS,
): { refused: string[]; warned: string[] } {
  const refused: string[] = [];
  const warned: string[] = [];
  if (!deployment.production || deployment.loopbackOnly) return { refused, warned };
  for (const need of needs)
    if (!need.configured) (need.required ? refused : warned).push(need.feature);
  return { refused, warned };
}
