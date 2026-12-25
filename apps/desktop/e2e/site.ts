import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Named as Better Auth names it (`apps/web/src/legal/storages.ts`). */
const COOKIE = "boardy.session_token";
/** What a screen the person has seen holds, looked for on the disk once they are signed out. */
export const SEEN = "a-screen-seen";

/** The web app and its API as the shell meets them: a sign-in page, pages, the code's exchange. */
export async function startSite() {
  let session = 0;
  const challenges = new Map<string, string>();
  const refreshes: (string | undefined)[] = [];
  let exchanges = 0;
  let down = false;
  let held: Promise<void> | undefined;
  const server = createServer(async (request, response): Promise<unknown> => {
    if (down) return request.socket.destroy();
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://site");
    const signedIn = request.headers.cookie?.includes(`${COOKIE}=${session}`) ?? false;
    const json = (status: number, body: unknown, headers = {}) =>
      response
        .writeHead(status, { "content-type": "application/json", ...headers })
        .end(JSON.stringify(body));
    if (pathname === "/api/auth/desktop/token") {
      exchanges++;
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const { code, codeVerifier } = JSON.parse(Buffer.concat(chunks).toString());
      const challenge = createHash("sha256").update(codeVerifier).digest("base64url");
      // The API refuses a request of another origin, and its cookie is `SameSite=Lax`.
      const ours = request.headers.origin === `http://${request.headers.host}`;
      if (!ours || challenges.get(code) !== challenge) return json(401, {});
      return json(
        200,
        { signedIn: true },
        {
          "set-cookie": `${COOKIE}=${++session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`,
        },
      );
    }
    if (pathname === "/api/v1/notifications") {
      refreshes.push(request.headers["x-session-refresh"]?.toString());
      await held;
      return signedIn ? json(200, { data: [], page: { nextCursor: null } }) : json(401, {});
    }
    if (pathname === "/api/auth/sign-out")
      return json(
        200,
        {},
        { "set-cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` },
      );
    if (pathname.startsWith("/videos/"))
      return response
        .writeHead(200, { "content-type": "video/mp4", "cache-control": "private, max-age=3600" })
        .end(Buffer.alloc(16 * 1024 ** 2));
    if (pathname === "/pictures/1")
      return response
        .writeHead(200, { "content-type": "image/webp", "cache-control": "private, max-age=3600" })
        .end(SEEN.repeat(1000));
    const login = pathname === "/login" || pathname === "/fr/connexion";
    const redirect = (location: string) => response.writeHead(302, { location }).end();
    // A link shared with anyone, and the page the web app shows once signed out.
    const open = login || pathname === "/" || pathname === "/shared";
    if (!signedIn && !open) return redirect(`/login?next=${encodeURIComponent(pathname)}`);
    if (searchParams.has("away")) return redirect("https://redirect.example.test/");
    return response
      .writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "script-src 'none'; frame-src *",
      })
      .end(
        `<title>${login ? "Login" : pathname} · Boardy</title><h1>${pathname}</h1><a id="link" href="https://link.example.test/">a link</a><script>document.title = "ran"</script>`,
      );
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    /** The person agrees in their browser. */
    agree: (code: string, challenge: string) => challenges.set(code, challenge),
    exchanges: () => exchanges,
    /** The session ended elsewhere: the app's cookie is there still, and worth nothing. */
    revoke: () => session++,
    refreshes,
    /** Whether it answers nothing, as with no network. */
    fall: (now: boolean) => {
      down = now;
    },
    /** Whoever asks for news from now on is answered, as they stood then, once let go. */
    holdNews: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      held = promise;
      return () => {
        held = undefined;
        resolve();
      };
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export type Site = Awaited<ReturnType<typeof startSite>>;
