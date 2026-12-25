import { moduleRoutes } from "../routing";
import { receiveRunCallback } from "./callbacks";
import { aiAcceptance } from "./proposals";

/** No route sets the AI's vendors or budget: they are the deployment's. */
const { router, mount } = moduleRoutes("ai");

mount("GET /api/v1/ai/acceptance", {
  summary: "How each AI task's proposals fared",
  description:
    "By task and prompt version, over the days proposals are kept: those open, accepted as proposed, edited, rejected, and the share accepted of those decided — the main measure of a task's quality. Owners and admins only.",
  errors: ["NO_ACTIVE_ORGANIZATION"],
  handler: ({ caller }) => aiAcceptance(caller.grant),
});

mount("POST /api/v1/webhooks/assemblyai", {
  summary: "AssemblyAI's callback that a transcription ended",
  description:
    "AssemblyAI posts `{ transcript_id, status }` with the run's token in `x-run-token`, which the API made when it started the run. A token that does not hold is refused 401; one that does enqueues the run's check, which reads the transcript from AssemblyAI. A callback sent again checks the run once.",
  errors: ["UNAUTHORIZED"],
  handler: ({ raw }) => receiveRunCallback("assemblyai", raw.body, raw.headers),
});

export { router as aiRoutes };
