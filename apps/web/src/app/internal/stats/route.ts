import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { answerStats } from "@/lib/monitor-stats";

/** Every method is answered, so no 405 tells this route from an unknown path. */
export const dynamic = "force-dynamic";

async function handler(request: Request) {
  return (await answerStats(request, serverEnv())) ?? notFound();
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
