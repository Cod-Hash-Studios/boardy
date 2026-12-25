import type { AiAdapter } from "@app/types";
import type { AiVendor } from "@app/types/modules/ai/enums";
import { assemblyAiAdapter } from "../../integrations/ai-assemblyai";
import { DEV_MODEL, devStandInAdapter } from "../../integrations/ai-dev";
import { openAiCompatibleAdapter } from "../../integrations/ai-openai-compatible";

/**
 * A vendor added to `AI_VENDORS` without its adapter here does not compile. This is the only file
 * allowed to import an AI integration (`biome.json`), so no module goes around the door.
 */
export const AI_ADAPTERS: Record<AiVendor, AiAdapter> = {
  "openai-compatible": openAiCompatibleAdapter,
  assemblyai: assemblyAiAdapter,
  dev: devStandInAdapter,
};

export { DEV_MODEL };
