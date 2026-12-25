import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { answerAppSiteAssociation } from "@/lib/app-links";

/** iOS universal links, read from the environment per request. A 404 while `MOBILE_IOS_APP_IDS` is unset. */
export const dynamic = "force-dynamic";

export function GET() {
  return answerAppSiteAssociation(serverEnv()) ?? notFound();
}
