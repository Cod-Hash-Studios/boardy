import { draining } from "@/lib/drain";

/**
 * The web server's own health, 503 while it drains on `SIGTERM` so the edge stops routing
 * (`lib/drain.ts`). A static route, so it wins over the `[...path]` API proxy.
 */
export const dynamic = "force-dynamic";

export function GET() {
  if (draining()) return Response.json({ status: "draining" }, { status: 503 });
  return Response.json({ status: "ok", timestamp: new Date().toISOString() });
}
