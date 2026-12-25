import type { AiUsage } from "@app/types";
import { type AiUnit, CAPABILITY_UNIT } from "@app/types/modules/ai/enums";

/**
 * The ledger records each price's version, so a changed price never rewrites what was spent.
 * Prices are copied from the vendor's list, so check them there before a release relies on them.
 */
export interface AiPrice {
  /** A name of `AI_ENDPOINTS`. */
  endpoint: string;
  model: string;
  unit: AiUnit;
  /** Micros of `currency` per million units read. */
  inMicrosPerMillion: number;
  /** Micros of `currency` per million units written. */
  outMicrosPerMillion: number;
  currency: string;
  /** A changed price takes a new version. */
  version: string;
}

export const AI_PRICES: readonly AiPrice[] = [
  {
    endpoint: "openai-eu",
    model: "gpt-4.1-mini-2025-04-14",
    unit: CAPABILITY_UNIT.structured,
    // $0.40 and $1.60 per million tokens.
    inMicrosPerMillion: 400_000,
    outMicrosPerMillion: 1_600_000,
    currency: "USD",
    version: "openai-eu/gpt-4.1-mini-2025-04-14/2025-04-14",
  },
  {
    endpoint: "assemblyai-eu",
    model: "universal-3-5-pro",
    unit: CAPABILITY_UNIT.transcription,
    // $0.21 an hour of audio, rounded up from 58,333,333.3 micros a million seconds.
    inMicrosPerMillion: 58_333_334,
    outMicrosPerMillion: 0,
    currency: "USD",
    version: "assemblyai-eu/universal-3-5-pro/2026-11-08",
  },
];

export function priceOf(
  endpoint: string,
  model: string,
  prices: readonly AiPrice[] = AI_PRICES,
): AiPrice | null {
  return prices.find((price) => price.endpoint === endpoint && price.model === model) ?? null;
}

/**
 * Unknown usage that the vendor may have billed costs the reservation, since the ledger never
 * undercounts. The door and the cleanup share this one rule.
 */
export function settledCost(
  price: PriceRates | null,
  spent: { usage: AiUsage | null; mayHaveBilled: boolean },
  reservedMicros: number,
): number {
  if (spent.usage !== null) return costOf(price, spent.usage);
  return spent.mayHaveBilled ? reservedMicros : 0;
}

/** A reservation keeps these (`ai_reservations`). */
export type PriceRates = Pick<AiPrice, "inMicrosPerMillion" | "outMicrosPerMillion">;

/** Rounded up, since the ledger never undercounts. */
export function costOf(price: PriceRates | null, usage: AiUsage): number {
  if (price === null) return 0;
  return Math.ceil(
    (usage.in * price.inMicrosPerMillion + usage.out * price.outMicrosPerMillion) / 1_000_000,
  );
}
