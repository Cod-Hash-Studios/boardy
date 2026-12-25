import { answers, fromVendor, inOrganization, NO_CONTENT, type Routes } from "../../route-entries";
import { aiAcceptanceSchema } from "./dto";

/** Only the module's own. A module running a task declares that task's routes. */
export const AI_ROUTES = {
  "GET /api/v1/ai/acceptance": inOrganization(answers(aiAcceptanceSchema), { act: "manageAi" }),
  // AssemblyAI's callback when a long run ends.
  "POST /api/v1/webhooks/assemblyai": fromVendor(NO_CONTENT),
} as const satisfies Routes;
