import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { answerMetrics } from "@/lib/metrics";

/**
 * A route of its own, not a dynamic segment, so any other path here reaches
 * the pages' catch-all and answers like any unknown path.
 */
export const dynamic = "force-dynamic";

async function handler(request: Request) {
  return (await answerMetrics(request, serverEnv(), "worker")) ?? notFound();
}

export {
  handler as GET,
  handler as HEAD,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
};
