import { describe, expect, it } from "bun:test";
import { AI_ADAPTERS } from "../../../../src/modules/ai/adapters";
import { aiNeeds, type PolicyInputs, policyProblems } from "../../../../src/modules/ai/boot";
import { AI_ENDPOINTS, AI_POLICY, type AiPolicyLine } from "../../../../src/modules/ai/policy";
import { AI_PRICES } from "../../../../src/modules/ai/prices";
import { PROBE_LINE as LINE, probePolicy } from "../../../helpers/ai";

const inputs = (overrides: Partial<PolicyInputs> = {}): PolicyInputs => ({
  policy: AI_POLICY,
  endpoints: AI_ENDPOINTS,
  prices: AI_PRICES,
  adapters: AI_ADAPTERS,
  production: false,
  loopbackOnly: false,
  keyed: [],
  callbackSecret: true,
  ...overrides,
});

const withLine = (line: AiPolicyLine) => probePolicy(line);

describe("the task policy's boot check", () => {
  it("passes the template's policy, in production once each endpoint has its key", () => {
    expect(policyProblems(inputs())).toEqual([]);
    expect(policyProblems(inputs({ production: true }))).toEqual([]);
  });

  it("passes a line on a vendor's endpoint at its priced model", () => {
    expect(policyProblems(inputs({ policy: withLine(LINE) }))).toEqual([]);
  });

  it("refuses an unpriced model, and a price in another currency", () => {
    expect(
      policyProblems(inputs({ policy: withLine({ ...LINE, model: "gpt-unpriced" }) })),
    ).toEqual([
      "probe.extract names gpt-unpriced at openai-eu, which AI_PRICES does not price: add its price (modules/ai/prices.ts).",
    ]);
    const euros = AI_PRICES.map((price) => ({ ...price, currency: "EUR" }));
    expect(policyProblems(inputs({ policy: withLine(LINE), prices: euros }))).toEqual([
      "probe.extract is priced in EUR, and the budgets in USD: price it in USD.",
    ]);
  });

  it("lets the dev stand-in run unpriced, and refuses it in production", () => {
    const dev = withLine({ ...LINE, endpoint: "dev" });
    expect(policyProblems(inputs({ policy: dev }))).toEqual([]);
    expect(policyProblems(inputs({ policy: dev, production: true }))).toEqual([
      "probe.extract runs on the dev stand-in, which production refuses: name a vendor's endpoint.",
    ]);
  });

  it("boots in production without a task's key, warning, unless its line is required", () => {
    const keyless = inputs({ policy: withLine(LINE), production: true });
    expect(policyProblems(keyless)).toEqual([]);
    expect(aiNeeds(keyless).warned).toEqual([
      "probe.extract names openai-eu, whose key AI_API_KEYS does not hold",
    ]);
    const required = inputs({ policy: withLine({ ...LINE, required: true }), production: true });
    expect(policyProblems(required)).toEqual([
      "probe.extract names openai-eu, whose key AI_API_KEYS does not hold",
    ]);
    expect(policyProblems({ ...required, loopbackOnly: true })).toEqual([]);
    expect(aiNeeds({ ...keyless, keyed: ["openai-eu"] }).warned).toEqual([]);
  });

  it("refuses a key under a name no endpoint holds, in any environment: a key under the old `assemblyai` booted and every transcription failed", () => {
    expect(policyProblems(inputs({ keyed: ["openai-eu", "assemblyai-eu"] }))).toEqual([]);
    const problem = `AI_API_KEYS holds a key for "assemblyai", which AI_ENDPOINTS does not hold: name it by one of ${Object.keys(AI_ENDPOINTS).join(", ")}.`;
    expect(policyProblems(inputs({ keyed: ["assemblyai"] }))).toEqual([problem]);
    expect(policyProblems(inputs({ keyed: ["assemblyai"], production: true }))).toEqual([problem]);
  });

  it("warns of a long run without its callback's secret", () => {
    const bare = inputs({
      policy: withLine({ ...LINE, endpoint: "dev", capability: "transcription" }),
      production: true,
      callbackSecret: false,
    });
    expect(aiNeeds(bare)).toEqual({
      refused: [],
      warned: ["a long run's callback needs AI_WEBHOOK_SECRET: each run completes by polling"],
    });
  });

  it("refuses a model priced twice", () => {
    const twice = [...AI_PRICES, { ...AI_PRICES[0], version: "again" }] as typeof AI_PRICES;
    expect(policyProblems(inputs({ prices: twice }))).toEqual([
      `AI_PRICES prices ${AI_PRICES[0]?.model} at ${AI_PRICES[0]?.endpoint} twice: keep its one current price, under a new version when it changed (modules/ai/prices.ts).`,
    ]);
  });

  it("refuses a capability the endpoint's adapter does not implement", () => {
    expect(
      policyProblems(inputs({ policy: withLine({ ...LINE, capability: "transcription" }) })),
    ).toEqual([
      "probe.extract asks transcription of the openai-compatible adapter, which does not implement it: choose an endpoint whose adapter does, or write it.",
    ]);
  });
});
