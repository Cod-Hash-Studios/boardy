import { notFound } from "next/navigation";
import { serverEnv } from "@/config/env";
import { publicEnv } from "@/config/env.public";
import { relayAnalytics } from "@/lib/analytics/relay";

/** Relays analytics events to PostHog. A static segment, so it wins over the `[...path]` API proxy. */
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return (
    (await relayAnalytics(request, path, {
      key: publicEnv.analytics.key,
      host: serverEnv().POSTHOG_HOST,
    })) ?? notFound()
  );
}
