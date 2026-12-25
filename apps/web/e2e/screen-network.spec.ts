import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { AddressInfo, Server } from "node:net";
import { BoardCanvas } from "./board-canvas";
import { expect, test } from "./fixtures";
import { seedScreens } from "./seed-screens";

/**
 * The person's own network, which a screen reaches nothing of (`docs/decisions/0032-…`, "Its
 * network"). In production the screens are a public site's; here they are served on the loopback, as
 * what they reach for is, so the browser is told to hold their origin for a public one.
 */
const SCREENS = process.env.E2E_SCREENS_PORT;
test.use({
  launchOptions: {
    args: [`--ip-address-space-overrides=127.0.0.1:${SCREENS}=public,[::1]:${SCREENS}=public`],
  },
});

const REACHES = ["fetch", "blind", "image"] as const;

test("BRD-07: a screen reaches nothing of the person's own machine or network, over http nor https", async ({
  browser,
  context,
  page,
  account,
}, testInfo) => {
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const [key, cert] = [testInfo.outputPath("key.pem"), testInfo.outputPath("cert.pem")];
  const self = ["-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1"];
  const keyed = ["-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert];
  execFileSync("openssl", ["req", "-x509", ...keyed, ...self], { stdio: "ignore" });
  const heard: string[] = [];
  const answer: RequestListener = (request, response) => {
    heard.push(request.url ?? "");
    response.writeHead(200, { "access-control-allow-origin": "*" });
    response.end();
  };
  const servers: Record<string, Server> = {
    http: createServer(answer),
    https: createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) }, answer),
  };
  // A context of its own: what the screen is refused is said in its console, as violations.
  const watched = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    storageState: await context.storageState(),
    ignoreHTTPSErrors: true,
  });
  try {
    const board = await watched.newPage();
    const addresses: string[] = [];
    for (const [scheme, server] of Object.entries(servers)) {
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      addresses.push(`${scheme}://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
    await seeded.write(
      "curieux.html",
      "Curieux",
      1000,
      undefined,
      `<script>
        const reach = (address) => [
          fetch(address + "/fetch"),
          fetch(address + "/blind", { mode: "no-cors" }),
          new Promise((done, failed) => {
            const image = new Image();
            image.onload = done;
            image.onerror = failed;
            image.src = address + "/image";
          }),
        ];
        Promise.allSettled(${JSON.stringify(addresses)}.flatMap(reach)).then((all) => {
          document.documentElement.dataset.told = all.map(({ status }) => status).join();
        });
      </script>`,
    );
    await new BoardCanvas(board).open(seeded.boardId);
    const root = board
      .frameLocator('[data-board-layer="live"] iframe[title="Curieux"]')
      .locator("html");
    const refused = addresses.flatMap(() => REACHES.map(() => "rejected")).join();
    await expect(root).toHaveAttribute("data-told", /./, { timeout: 30_000 });
    expect(await root.getAttribute("data-told")).toBe(refused);
    // Refused before it left, not only kept from the screen: the servers, which do answer, heard none.
    expect(heard).toEqual([]);
    for (const address of addresses)
      expect((await watched.request.get(`${address}/up`)).status()).toBe(200);
    expect(heard).toEqual(["/up", "/up"]);
  } finally {
    await watched.close();
    for (const server of Object.values(servers)) server.close();
  }
});
