import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * The API as the synced folder sees it, in memory: the outline, the files' reads and writes with
 * their idempotency keys, the board's room as a stream of events, and refusals planted per path.
 */

export const SECRET = `cb_${"a".repeat(43)}`;

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

export interface Recorded {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: string;
}

interface Planted {
  status: number;
  headers?: Record<string, string>;
  code?: string;
  detail?: string;
}

export class FakeApi {
  readonly boardId = randomUUID();
  readonly projectId = randomUUID();
  readonly pageId = randomUUID();
  screens = new Map<string, string>();
  parts = new Map<string, string>();
  variables: string | null = null;
  assets = new Map<string, Buffer>();
  /** Each write the API applied, a replay excluded. */
  writes: { path: string; key: string }[] = [];
  requests: Recorded[] = [];
  revoked = false;
  private keys = new Map<string, string>();
  private planted = new Map<string, Planted[]>();
  private rooms = new Set<ServerResponse>();
  private server: Server;
  origin = "";
  imageDrawn = true;
  /** What a screen's image is said to be: a WebP, or a PNG the board has not encoded again yet. */
  imageType: "image/webp" | "image/png" = "image/webp";
  /** Stops answering writes until released, to hold a send in flight. */
  hold: Promise<void> | null = null;
  /** The most screens and parts being read at once. */
  mostRead = 0;
  private reading = 0;
  /** Run as a room is asked for, before it joins: a write no room hears. */
  beforeJoin: (() => void) | null = null;

  constructor() {
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://localhost:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    for (const room of this.rooms) room.destroy();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** The next answers to a request on `path` (its URL's path), in order, before the real one. */
  plant(path: string, ...answers: Planted[]): void {
    this.planted.set(path, [...(this.planted.get(path) ?? []), ...answers]);
  }

  /** Every room listening hears it. */
  emit(event: unknown): void {
    for (const room of this.rooms) room.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  /** The network cut: every room's stream dropped. */
  cut(): void {
    for (const room of this.rooms) room.destroy();
    this.rooms.clear();
  }

  get listening(): number {
    return this.rooms.size;
  }

  /** Another writer changes a screen: written on the board, then told to the room. */
  writeByOther(path: string, html: string): void {
    this.screens.set(path, html);
    this.emit({ type: "changed", subject: "screen", path, sha256: sha(html) });
  }

  sent(path: string): Recorded[] {
    return this.requests.filter((r) => r.method === "PUT" && r.path === path);
  }

  private outline() {
    return {
      boardId: this.boardId,
      projectId: this.projectId,
      name: "Pomelo",
      screens: [...this.screens].map(([path, html]) => ({
        id: randomUUID(),
        path,
        title: path.replace(".html", ""),
        pageId: this.pageId,
        page: "Accueil",
        sections: ["Onboarding"],
        sha256: sha(html),
        warnings: [],
        faults: [],
        missingParts: [],
        writtenByAgent: true,
      })),
      parts: [...this.parts].map(([name, html]) => ({
        path: `parts/${name}`,
        sha256: sha(html),
        usedBy: [],
      })),
      variables: {
        path: "variables.css",
        sha256: this.variables === null ? null : sha(this.variables),
      },
      assets: [...this.assets].map(([name, bytes]) => ({
        path: `assets/${name}`,
        sha256: sha(bytes),
        size: bytes.byteLength,
        url: `${this.origin}/signed/assets/${name}`,
      })),
    };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const url = new URL(request.url ?? "/", this.origin);
    const path = url.pathname;
    this.requests.push({ method: request.method ?? "", path, headers: request.headers, body });
    const json = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(status < 400 ? { data: value } : value));
    };
    const problem = (status: number, code: string, detail: string, headers = {}) =>
      json(status, { type: "about:blank", title: "", status, detail, code }, headers);

    if (path.startsWith("/signed/")) {
      const name = path.split("/").at(-1) ?? "";
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(path.includes("/image/") ? Buffer.from("IMAGE") : this.assets.get(name));
      return;
    }
    if (request.headers.authorization !== `Bearer ${SECRET}`)
      return problem(401, "UNAUTHORIZED", "No such link");
    if (this.revoked) return problem(401, "AGENT_LINK_REVOKED", "This link was removed");
    const planted = this.planted.get(path)?.shift();
    if (planted)
      return problem(
        planted.status,
        planted.code ?? "PLANTED",
        planted.detail ?? "Planted",
        planted.headers,
      );

    const board = `/api/v1/boards/${this.boardId}`;
    const project = `/api/v1/projects/${this.projectId}`;
    if (request.method === "GET" && path === `${board}/outline`) return json(200, this.outline());
    if (request.method === "POST" && path === `${board}/live`) {
      this.beforeJoin?.();
      this.beforeJoin = null;
      response.writeHead(200, { "content-type": "text/event-stream" });
      this.rooms.add(response);
      response.on("close", () => this.rooms.delete(response));
      response.write(
        `data: ${JSON.stringify({ type: "joined", connection: "c", key: null, userId: "u", heartbeatMs: 15000 })}\n\n`,
      );
      return;
    }
    if (request.method === "GET" && path === `${project}/variables`)
      return json(200, {
        path: "variables.css",
        css: this.variables ?? "",
        sha256: this.variables === null ? null : sha(this.variables),
      });
    const screenImage = path.match(new RegExp(`^${board}/screens/([^/]+)/image$`));
    if (request.method === "GET" && screenImage) {
      const drawn = this.imageDrawn;
      this.imageDrawn = true;
      return json(200, {
        status: drawn ? "ready" : "drawing",
        url: drawn
          ? `${this.origin}/signed/image/${screenImage[1]}.${this.imageType === "image/png" ? "png" : "webp"}`
          : null,
        mediaType: drawn ? this.imageType : null,
        width: 640,
        drawnAt: null,
        warnings: drawn ? [{ kind: "viewport_bound" }] : [],
        faults: [],
      });
    }
    const screen = path.match(new RegExp(`^${board}/screens/([^/]+)$`));
    const part = path.match(new RegExp(`^${board}/parts/([^/]+)$`));
    const asset = path.match(new RegExp(`^${project}/assets/([^/]+)$`));
    if (request.method === "GET" && (screen || part)) {
      this.reading += 1;
      this.mostRead = Math.max(this.mostRead, this.reading);
      // As long as the calls that came together take to be counted.
      await new Promise((resolve) => setTimeout(resolve, 5));
      this.reading -= 1;
      const name = decodeURIComponent((screen ?? part)?.[1] ?? "");
      const html = (screen ? this.screens : this.parts).get(name);
      if (html === undefined) return problem(404, "NOT_FOUND", "No such file");
      return json(200, { path: name, sha256: sha(html), html, revision: 1 });
    }
    if (request.method === "PUT") {
      if (request.headers["content-type"] !== "application/json")
        return problem(415, "UNSUPPORTED", "JSON only");
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string") return problem(428, "IDEMPOTENCY_KEY_REQUIRED", "A key");
      if (this.hold) await this.hold;
      const replay = this.keys.get(key);
      if (replay !== undefined) {
        response.writeHead(200, {
          "content-type": "application/json",
          "idempotent-replay": "true",
        });
        response.end(replay);
        return;
      }
      const input = JSON.parse(body) as {
        html?: string;
        css?: string;
        data?: string;
        base?: string;
      };
      const held = part ? this.parts.get(decodeURIComponent(part[1] ?? "")) : this.variables;
      const now = held == null ? undefined : sha(held);
      const same = now === sha(input.html ?? input.css ?? "");
      if ((part || path === `${project}/variables`) && now !== input.base && !same)
        return problem(412, "REVISION_CHANGED", "Someone else wrote it");
      let answer: unknown;
      if (screen) {
        const name = decodeURIComponent(screen[1] ?? "");
        this.screens.set(name, input.html ?? "");
        answer = { path: name, sha256: sha(input.html ?? "") };
      } else if (part) {
        const name = decodeURIComponent(part[1] ?? "");
        this.parts.set(name, input.html ?? "");
        answer = { path: `parts/${name}`, sha256: sha(input.html ?? ""), usedBy: [] };
      } else if (path === `${project}/variables`) {
        this.variables = input.css ?? "";
        answer = { path: "variables.css", sha256: sha(this.variables), size: 0 };
      } else if (asset) {
        const bytes = Buffer.from(input.data ?? "", "base64");
        this.assets.set(asset[1] ?? "", bytes);
        answer = { path: `assets/${asset[1]}`, sha256: sha(bytes), size: bytes.byteLength };
      } else return problem(404, "NOT_FOUND", "No such route");
      const text = JSON.stringify({ data: answer });
      this.keys.set(key, text);
      this.writes.push({ path, key });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(text);
      return;
    }
    return problem(404, "NOT_FOUND", "No such route");
  }
}
