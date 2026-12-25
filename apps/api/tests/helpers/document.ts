import { recorded } from "@app/tooling/oasdiff";
import { createApp } from "../../src/app";

/**
 * The OpenAPI document of the built app, the only place that knows every
 * module's schemas. `openapi.test.ts` compares it to the recorded one, and `bun run api:shapes` records it.
 */
export async function servedDocument(): Promise<ReturnType<typeof recorded>> {
  const app = createApp({ logger: false });
  const response = await app.request("/api/v1/openapi.json");
  if (response.status !== 200) throw new Error(`the API's document answered ${response.status}`);
  return recorded(await response.json());
}

if (import.meta.main) {
  console.log(JSON.stringify(await servedDocument()));
  // The app's pool and timers would hold the process open.
  process.exit(0);
}
