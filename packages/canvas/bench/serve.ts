import { join } from "node:path";

/** The policy the app is served with: a trial that needs more than it would not run there. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src blob:";

/** Serves the trial page on a free port of this machine, built once. */
export async function serveTrial(port = 0): Promise<{ url: string; stop: () => Promise<void> }> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "page.ts"), join(import.meta.dir, "tile.worker.ts")],
    naming: { entry: "[name].[ext]" },
    target: "browser",
    splitting: true,
    minify: true,
  });
  const scripts = new Map(
    built.outputs.map((file) => [`/${file.path.replace(/^\.\//, "")}`, file]),
  );
  const server = Bun.serve({
    port,
    hostname: "localhost",
    fetch(request) {
      const { pathname } = new URL(request.url);
      const script = scripts.get(pathname);
      if (script) return new Response(script, { headers: { "content-type": "text/javascript" } });
      if (pathname !== "/") return new Response(null, { status: 404 });
      return new Response(Bun.file(join(import.meta.dir, "index.html")), {
        headers: { "content-security-policy": CSP },
      });
    },
  });
  return { url: server.url.href, stop: () => server.stop(true) };
}
