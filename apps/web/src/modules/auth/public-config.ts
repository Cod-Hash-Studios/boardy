import "server-only";
import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { headers } from "next/headers";
import { ApiUnavailableError, fetchApi } from "@/lib/api/server";
import { reportError } from "@/lib/observability";
import { REQUEST_ID_HEADER } from "@/lib/request-headers";

/** Throws on an outage: a login page with silently fewer options would hide the incident. */
export async function getPublicConfig(): Promise<PublicConfigDTO> {
  // No forwarded cookie: the answer is the same for everyone.
  const answer = await fetchApi("GET /api/v1/config", {});
  if (!answer.ok) throw new ApiUnavailableError(answer.status);
  return answer.body.data;
}

/**
 * Reports an outage and returns `null`, so the page still renders without Google sign-in.
 * `where` names the page in the report.
 */
export async function readPublicConfig(where: string): Promise<PublicConfigDTO | null> {
  try {
    return await getPublicConfig();
  } catch (error) {
    reportError("a page could not read the runtime config", error, {
      where,
      requestId: (await headers()).get(REQUEST_ID_HEADER) ?? undefined,
    });
    return null;
  }
}
