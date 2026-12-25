import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { answerAssetLinks } from "@/lib/app-links";

/** Android App Links, read from the environment per request. A 404 while `MOBILE_ANDROID_PACKAGE` is unset. */
export const dynamic = "force-dynamic";

export function GET() {
  return answerAssetLinks(serverEnv()) ?? notFound();
}
