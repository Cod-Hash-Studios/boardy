import { fetchWithin } from "@app/utils/outbound";
import { serverEnv } from "@/config/env";

/**
 * The two documents a connector's client reads to learn how to sign in (RFC 9728, RFC 8414,
 * AGT-03), which must stand at the root of the address the connector is served on, this origin.
 * The API writes them; this hands them on, and nothing else of `/.well-known`.
 */
export const dynamic = "force-dynamic";

const SERVED = ["oauth-protected-resource", "oauth-authorization-server"];
const WAIT_MS = 5000;

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (!SERVED.includes(path[0] ?? "") || path.some((step) => step === "." || step === ".."))
    return new Response(null, { status: 404 });
  const target = new URL(
    `/.well-known/${path.map(encodeURIComponent).join("/")}`,
    serverEnv().API_URL,
  );
  try {
    const answer = await fetchWithin(WAIT_MS, target, { headers: { accept: "application/json" } });
    return new Response(await answer.text(), {
      status: answer.status,
      headers: {
        "content-type": answer.headers.get("content-type") ?? "application/json",
        "cache-control": "public, max-age=300",
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
