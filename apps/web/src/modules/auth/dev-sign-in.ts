import "server-only";
import { DEMO_PEOPLE, type DemoPeople } from "./demo-people";
import { getPublicConfig } from "./public-config";

export interface DevSignInOffer {
  code: string;
  people: DemoPeople;
}

/**
 * `null` is the page's 404. The API publishes its fixed code on a loopback stack alone, so its
 * refusal in production (`apps/api/src/config/env.ts`) is the one that decides. An API that does
 * not answer offers none.
 */
export async function devSignInOffer(): Promise<DevSignInOffer | null> {
  const config = await getPublicConfig().catch(() => null);
  const code = config?.auth.testCode ?? null;
  return code === null ? null : { code, people: DEMO_PEOPLE };
}
