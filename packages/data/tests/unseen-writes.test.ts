import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { until } from "@app/testing/wait";
import { ORGANIZATION_HEADER } from "@app/types";
import {
  MutationObserver,
  type MutationObserverOptions,
  onlineManager,
  type QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { setApiClient } from "../src/api-client";
import {
  type Made,
  madeNow,
  moduleWriteOptions,
  useUnsentWrites,
  useWaitingWrites,
} from "../src/hooks/write";
import { createIdempotencyKeys } from "../src/idempotency";
import { renameOrganization } from "../src/modules/organizations/service";
import { renameMe } from "../src/modules/users/service";
import { createQueryClient } from "../src/query-client";
import { endSession } from "../src/session";
import { type AppApiClient, createApiClient } from "../src/transport";
import { unseen } from "../src/unseen-writes";

/** The fake server plays the API's own guard: it answers in the organization named, to its members alone. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const LIST = ["rows", "list", A] as const;

interface Received {
  method: string;
  path: string;
  organization: string | null;
  key: string | null;
}

/** Only the paths the test sets are answered. */
const api = {
  members: new Set<string>(),
  received: [] as Received[],
  answers: new Map<string, () => Response | Promise<Response>>(),
};
let peer: Peer;
let apiClient: AppApiClient;
const done = () => Response.json({ data: {} });

beforeEach(() => {
  api.members = new Set([A, B]);
  peer = startPeer(async (request) => {
    const { pathname } = new URL(request.url);
    const organization = request.headers.get(ORGANIZATION_HEADER);
    api.received.push({
      method: request.method,
      path: pathname,
      organization,
      key: request.headers.get("idempotency-key"),
    });
    if (organization && !api.members.has(organization))
      return Response.json({ code: "NO_ACTIVE_ORGANIZATION" }, { status: 403 });
    return api.answers.get(`${request.method} ${pathname}`)?.();
  });
  apiClient = createApiClient({ url: (path) => `${peer.origin}${path}`, timeoutMs: 2_000 });
  apiClient.showOrganization(A);
  setApiClient(apiClient);
});

const mounted = new Set<QueryClient>();

afterEach(async () => {
  onlineManager.setOnline(true);
  for (const queryClient of mounted) queryClient.unmount();
  mounted.clear();
  api.received = [];
  api.answers.clear();
  apiClient.showOrganization(A);
  await peer.stop();
});

function client() {
  const queryClient = createQueryClient();
  // Mounted as an app's provider does, so the network coming back resumes paused writes.
  queryClient.mount();
  mounted.add(queryClient);
  return queryClient;
}

let sequence = 0;
const keys = () => createIdempotencyKeys(() => `"key-${++sequence}"`);

const KEY = ["rows", "rename"] as const;
function renaming(queryClient: QueryClient) {
  return moduleWriteOptions(queryClient, keys(), {
    mutationKey: [...KEY],
    mutationFn: (name: string, { organization }) =>
      renameOrganization(name, { revision: 1, organization }),
    stale: () => [],
  });
}

function make<T, R, C>(
  queryClient: QueryClient,
  options: MutationObserverOptions<R, Error, Made<T>, C>,
  input: NoInfer<T>,
  { leaves = true } = {},
) {
  const observer = new MutationObserver(queryClient, options);
  const settled = observer.mutate(madeNow(input)).catch(() => undefined);
  if (leaves) observer.reset();
  return settled;
}

const paused = (queryClient: QueryClient) =>
  until("the write paused offline", () =>
    queryClient
      .getMutationCache()
      .getAll()
      .some((mutation) => mutation.state.isPaused),
  );

/** Removed while they were away: the app then shows another. */
function removedFromA() {
  api.members.delete(A);
  apiClient.showOrganization(B);
}

const listed = (queryClient: QueryClient, status: "pending" | "error") =>
  queryClient
    .getMutationCache()
    .findAll({ mutationKey: ["rows"], status, predicate: unseen })
    .map((mutation) => mutation.state.variables);

function Probe<T>({ useValue, out }: { useValue: () => T; out: { value: T }[] }) {
  out.push({ value: useValue() });
  return null;
}

function rendered<T>(queryClient: QueryClient, hook: () => T): T {
  const out: { value: T }[] = [];
  renderToString(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(Probe<T>, { useValue: hook, out }),
    ),
  );
  const last = out.at(-1);
  if (!last) throw new Error("the hook did not render");
  return last.value;
}

describe("a write made offline, another organization shown before the network came back", () => {
  it("of a person's own (W1): sent once back, naming no organization, and done", async () => {
    api.answers.set("PATCH /api/v1/me", done);
    const queryClient = client();
    onlineManager.setOnline(false);
    const settled = make(
      queryClient,
      moduleWriteOptions(queryClient, keys(), {
        mutationKey: ["rows", "me"],
        mutationFn: (name: string) => renameMe(name, { revision: 1 }),
        stale: () => [],
      }),
      "Ada",
    );
    await paused(queryClient);
    apiClient.showOrganization(B);
    onlineManager.setOnline(true);
    await settled;
    expect(api.received).toEqual([
      { method: "PATCH", path: "/api/v1/me", organization: null, key: null },
    ]);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it("of an organization's: sent in the one it was made in, and done", async () => {
    api.answers.set("PATCH /api/v1/organization", done);
    const queryClient = client();
    onlineManager.setOnline(false);
    const settled = make(queryClient, renaming(queryClient), "Acme");
    await paused(queryClient);
    apiClient.showOrganization(B);
    onlineManager.setOnline(true);
    await settled;
    expect(api.received.map((r) => r.organization)).toEqual([A]);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it("of an organization left since: refused 403, and listed not sent", async () => {
    const queryClient = client();
    onlineManager.setOnline(false);
    const settled = make(queryClient, renaming(queryClient), "Acme");
    await paused(queryClient);
    expect(listed(queryClient, "pending")).toEqual([{ input: "Acme", organization: A }]);
    removedFromA();
    onlineManager.setOnline(true);
    await settled;
    expect(api.received.map((r) => r.organization)).toEqual([A]);
    expect(listed(queryClient, "error")).toEqual([{ input: "Acme", organization: A }]);
  });

  it("optimistic, a deletion: its patch put back on the refusal, and listed not sent", async () => {
    const queryClient = client();
    queryClient.setQueryData(LIST, ["a", "b"]);
    onlineManager.setOnline(false);
    const settled = make(
      queryClient,
      moduleWriteOptions<string, unknown, string[]>(queryClient, keys(), {
        mutationKey: ["rows", "delete"],
        mutationFn: (_id, { organization }) =>
          renameOrganization("gone", { revision: 1, organization }),
        stale: () => [],
        optimistic: { queryKey: LIST, apply: (rows, id) => rows?.filter((row) => row !== id) },
      }),
      "a",
    );
    await until("its patch shown", () => queryClient.getQueryData<string[]>(LIST)?.length === 1);
    removedFromA();
    onlineManager.setOnline(true);
    await settled;
    expect(queryClient.getQueryData(LIST)).toEqual(["a", "b"]);
    expect(listed(queryClient, "error")).toEqual([{ input: "a", organization: A }]);
  });
});

describe("a write no screen shows", () => {
  it("refused while its screen is open, is that screen's alone; refused unseen, it is listed", async () => {
    api.answers.set("PATCH /api/v1/organization", () =>
      Response.json({ code: "REVISION_CHANGED" }, { status: 412 }),
    );
    const queryClient = client();
    await make(queryClient, renaming(queryClient), "open", { leaves: false });
    expect(listed(queryClient, "error")).toEqual([]);
    await make(queryClient, renaming(queryClient), "closed");
    expect(listed(queryClient, "error")).toEqual([{ input: "closed", organization: A }]);
  });

  it("sent, leaves the cache", async () => {
    api.answers.set("PATCH /api/v1/organization", done);
    const queryClient = client();
    await make(queryClient, renaming(queryClient), "Acme");
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it("waiting, is listed by useWaitingWrites() with what it was made of, and gone once sent", async () => {
    api.answers.set("PATCH /api/v1/organization", done);
    const queryClient = client();
    onlineManager.setOnline(false);
    const settled = make(queryClient, renaming(queryClient), "Acme");
    await paused(queryClient);
    const [row] = rendered(queryClient, () => useWaitingWrites<string>([...KEY]));
    expect(row).toMatchObject({ mutationKey: [...KEY], input: "Acme", organization: A });
    onlineManager.setOnline(true);
    await settled;
    expect(rendered(queryClient, () => useWaitingWrites<string>([...KEY]))).toEqual([]);
  });

  it("refused, is listed by useUnsentWrites(); send() sends it again with its key, in its organization", async () => {
    let refusals = 1;
    api.answers.set("PATCH /api/v1/organization", () =>
      refusals-- > 0
        ? Response.json({ code: "INTERNAL_ERROR" }, { status: 500 })
        : Response.json({ data: {} }),
    );
    const queryClient = client();
    await make(queryClient, renaming(queryClient), "x");
    const unsent = () => rendered(queryClient, () => useUnsentWrites<string>([...KEY]));
    const [row] = unsent().writes;
    expect(row).toMatchObject({ input: "x", organization: A });
    // Resent while another organization is shown: it lands where it was made.
    apiClient.showOrganization(B);
    unsent().send(row?.id ?? -1);
    await until("the write sent", () => unsent().writes.length === 0 && api.received.length === 2);
    expect(api.received.map((r) => r.organization)).toEqual([A, A]);
    expect(new Set(api.received.map((r) => r.key)).size).toBe(1);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });

  it("dropped by useUnsentWrites(), is gone and never sent again", async () => {
    api.answers.set("PATCH /api/v1/organization", () =>
      Response.json({ code: "FORBIDDEN" }, { status: 403 }),
    );
    const queryClient = client();
    await make(queryClient, renaming(queryClient), "Acme");
    const unsent = () => rendered(queryClient, () => useUnsentWrites<string>([...KEY]));
    const [row] = unsent().writes;
    expect(row).toBeDefined();
    unsent().drop(row?.id ?? -1);
    expect(unsent().writes).toEqual([]);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    unsent().send(row?.id ?? -1);
    expect(api.received).toHaveLength(1);
  });
});

describe("the end of a session", () => {
  it("a write still under way, refused once the session ended, is shown to no one", async () => {
    let answer: (response: Response) => void = () => undefined;
    api.answers.set(
      "PATCH /api/v1/organization",
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    const queryClient = client();
    const settled = make(queryClient, renaming(queryClient), "secret of person 1");
    await until("the write reached the API", () => api.received.length === 1);
    expect(listed(queryClient, "pending")).toHaveLength(1);
    await endSession(queryClient);
    answer(Response.json({ code: "UNAUTHORIZED" }, { status: 401 }));
    await settled;
    expect(listed(queryClient, "error")).toEqual([]);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });
});
