import type { AiAdapter, AiLongRunCapability } from "@app/types";
import type { AiVendor } from "@app/types/modules/ai/enums";
import { log } from "../../common/logger";
import { type Deployment, type DeploymentNeed, deploymentNeeds } from "../../common/requirements";
import { env } from "../../config/env";
import { AI_ADAPTERS } from "./adapters";
import { AI_ENDPOINTS, AI_POLICY, type AiEndpoint, type AiPolicy, policyLines } from "./policy";
import { AI_PRICES, type AiPrice, priceOf } from "./prices";

/** Each a parameter, so a test can plant a mistake. */
export interface PolicyInputs extends Deployment {
  policy: AiPolicy;
  endpoints: Record<string, AiEndpoint>;
  prices: readonly AiPrice[];
  adapters: Record<AiVendor, AiAdapter>;
  /** The endpoints whose key `AI_API_KEYS` holds. */
  keyed: readonly string[];
  /** Whether `AI_WEBHOOK_SECRET` is set. */
  callbackSecret: boolean;
}

/** Completed by a vendor's callback or by polling. */
const LONG_RUNS = { transcription: true } as const satisfies Record<AiLongRunCapability, true>;

/** Each problem is a sentence naming the task and what to do instead. */
export function policyProblems(inputs: PolicyInputs): string[] {
  const { policy, endpoints, prices, adapters, production } = inputs;
  const problems: string[] = [];
  for (const [task, line] of Object.entries(policyLines(policy))) {
    const endpoint = endpoints[line.endpoint];
    if (!endpoint) {
      problems.push(
        `${task} names the endpoint "${line.endpoint}", which AI_ENDPOINTS does not hold.`,
      );
      continue;
    }
    const capability = line.capability === "choice" ? "structured" : line.capability;
    if (!adapters[endpoint.vendor][capability])
      problems.push(
        `${task} asks ${line.capability} of the ${endpoint.vendor} adapter, which does not implement it: choose an endpoint whose adapter does, or write it.`,
      );
    if (endpoint.vendor === "dev") {
      if (production)
        problems.push(
          `${task} runs on the dev stand-in, which production refuses: name a vendor's endpoint.`,
        );
      continue;
    }
    const price = priceOf(line.endpoint, line.model, prices);
    if (!price)
      problems.push(
        `${task} names ${line.model} at ${line.endpoint}, which AI_PRICES does not price: add its price (modules/ai/prices.ts).`,
      );
    else if (price.currency !== policy.currency)
      problems.push(
        `${task} is priced in ${price.currency}, and the budgets in ${policy.currency}: price it in ${policy.currency}.`,
      );
  }
  // A key under a typo'd or renamed endpoint would boot, then fail every call `unavailable`.
  for (const name of inputs.keyed)
    if (!Object.hasOwn(endpoints, name))
      problems.push(
        `AI_API_KEYS holds a key for "${name}", which AI_ENDPOINTS does not hold: name it by one of ${Object.keys(endpoints).join(", ")}.`,
      );
  const priced = prices.map((price) => `${price.model} at ${price.endpoint}`);
  for (const twice of new Set(priced.filter((name, i) => priced.indexOf(name) !== i)))
    problems.push(
      `AI_PRICES prices ${twice} twice: keep its one current price, under a new version when it changed (modules/ai/prices.ts).`,
    );
  return [...problems, ...aiNeeds(inputs).refused];
}

/**
 * A line marked `required` refuses to boot without its key. Any other boots keyless, its calls
 * failing `unavailable`. Without the callback secret, each long run completes by polling.
 */
export function aiNeeds(inputs: PolicyInputs): { refused: string[]; warned: string[] } {
  const needs: DeploymentNeed[] = [];
  const lines = Object.entries(policyLines(inputs.policy)).map(([task, line]) => ({ task, line }));
  for (const { task, line } of lines)
    if (inputs.endpoints[line.endpoint] && inputs.endpoints[line.endpoint]?.vendor !== "dev")
      needs.push({
        feature: `${task} names ${line.endpoint}, whose key AI_API_KEYS does not hold`,
        required: line.required === true,
        configured: inputs.keyed.includes(line.endpoint),
      });
  if (lines.some(({ line }) => Object.hasOwn(LONG_RUNS, line.capability)))
    needs.push({
      feature: "a long run's callback needs AI_WEBHOOK_SECRET: each run completes by polling",
      required: false,
      configured: inputs.callbackSecret,
    });
  return deploymentNeeds(needs, inputs);
}

/** Runs in both processes, from `registerModuleHooks()`. */
export function checkAiPolicy(): void {
  const inputs: PolicyInputs = {
    policy: AI_POLICY,
    endpoints: AI_ENDPOINTS,
    prices: AI_PRICES,
    adapters: AI_ADAPTERS,
    production: env.isProduction,
    loopbackOnly: env.E2E_LOOPBACK_ONLY,
    keyed: Object.keys(env.AI_API_KEYS),
    callbackSecret: env.AI_WEBHOOK_SECRET !== undefined,
  };
  const { warned } = aiNeeds(inputs);
  if (warned.length > 0)
    log.warn("AI features this deployment does not configure fail at each use", {
      needs: warned,
    });
  const problems = policyProblems(inputs);
  if (problems.length > 0)
    throw new Error(
      `The AI task policy is refused:\n${problems.map((p) => `  • ${p}`).join("\n")}`,
    );
}
