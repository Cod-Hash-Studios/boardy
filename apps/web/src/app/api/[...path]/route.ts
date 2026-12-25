import type { NextRequest } from "next/server";
import { serverEnv } from "@/config/env";
import { proxyToApi } from "@/lib/api/proxy";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

async function handler(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const env = serverEnv();
  return proxyToApi(request, {
    apiUrl: env.API_URL,
    path,
    search: request.nextUrl.search,
  });
}

export {
  handler as GET,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as OPTIONS,
  handler as HEAD,
};
