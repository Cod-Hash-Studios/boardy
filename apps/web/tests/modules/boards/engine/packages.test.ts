import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { until } from "@app/testing/wait";
import type {
  PackageFilesDTO,
  PackageIndexDTO,
  ScreenPackagesDTO,
} from "@app/types/modules/screens/dto";
import {
  type DocumentKept,
  type FileKept,
  type Forgotten,
  type IndexKept,
  KEPT_SCREENS_BYTES,
} from "@/lib/kept-screens";
import {
  type PackageSource,
  type PackageStore,
  ScreenPackages,
} from "@/modules/boards/engine/packages";

/**
 * A screen's page kept on the machine: laid from the shell only
 * when all of it is kept and current, and read in two lanes, the screen looked at never waiting
 * behind a read ahead.
 */
const TAG = "t.1";
const SHELL = "/shell/abc.html";
const ORIGIN = "https://screens.example.com/b/token/";
const b64 = (text: string) => btoa(text);

function memoryStore(
  trim: () => Forgotten = () => ({ documents: [], files: [], weight: 0 }),
): PackageStore & {
  bytes: Map<string, ArrayBuffer>;
  documents: Map<string, DocumentKept>;
  trims: number;
} {
  const documents = new Map<string, DocumentKept>();
  const files = new Map<string, FileKept>();
  const indexes = new Map<string, IndexKept>();
  const bytes = new Map<string, ArrayBuffer>();
  return {
    bytes,
    documents,
    trims: 0,
    async touch() {
      return true;
    },
    async trim() {
      this.trims++;
      const gone = trim();
      for (const one of gone.documents) documents.delete(one.screen);
      return gone;
    },
    async held() {
      return { documents: [...documents.values()], files: [...files.values()] };
    },
    async index(board) {
      return indexes.get(board) ?? null;
    },
    async documentBytes(key) {
      return bytes.get(`d:${key}`) ?? null;
    },
    async fileBytes(sha) {
      return bytes.get(`f:${sha}`) ?? null;
    },
    async putDocument(document, data) {
      documents.set(document.screen, document);
      bytes.set(`d:${document.key}`, data);
      return true;
    },
    async putFile(file, data) {
      files.set(file.sha256, file);
      bytes.set(`f:${file.sha256}`, data);
      return true;
    },
    async putIndex(kept) {
      indexes.set(kept.board, kept);
      return true;
    },
  };
}

function index(seal: string, logo = "sha-logo"): PackageIndexDTO {
  return {
    tag: TAG,
    shell: SHELL,
    seal,
    files: [
      { path: "variables.css", sha256: "sha-vars", mediaType: "text/css", size: 4 },
      { path: "assets/logo.png", sha256: logo, mediaType: "image/png", size: 4 },
      { path: "assets/clip.mp4", sha256: "sha-clip", mediaType: "video/mp4", size: 9 },
    ],
  };
}

interface Held<T> {
  resolve: (value: T) => void;
}

/** The API, its answers held until the test lets them go. */
function heldSource(current: { index: PackageIndexDTO }) {
  const asked: { kind: "packages" | "files"; ids: readonly string[]; ahead: boolean }[] = [];
  const pending: Held<unknown>[] = [];
  const source: PackageSource = {
    packages(ids, ahead) {
      asked.push({ kind: "packages", ids, ahead });
      return new Promise<ScreenPackagesDTO>((resolve) =>
        pending.push({ resolve: () => resolve(packagesOf(ids)) } as Held<unknown>),
      );
    },
    async index() {
      return current.index;
    },
    files(paths, ahead) {
      asked.push({ kind: "files", ids: paths, ahead });
      return new Promise<PackageFilesDTO>((resolve) =>
        pending.push({ resolve: () => resolve(filesOf(paths, current.index)) } as Held<unknown>),
      );
    },
  };
  const release = async () => {
    await settle();
    while (pending.length > 0) {
      pending.shift()?.resolve(undefined);
      await settle();
    }
  };
  return { source, asked, release };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

function packagesOf(ids: readonly string[]): ScreenPackagesDTO {
  return {
    packages: ids.map((id) => ({
      screenId: id,
      key: `${id}@1.${TAG}`,
      version: 1,
      document: b64("<p>page</p>"),
      names: ["variables.css", "assets/logo.png", "assets/clip.mp4", "files/x"],
    })),
    absent: [],
  };
}

function filesOf(paths: readonly string[], current: PackageIndexDTO): PackageFilesDTO {
  return {
    files: paths.flatMap((path) => {
      const entry = current.files.find((one) => one.path === path);
      return entry
        ? [{ path, sha256: entry.sha256, mediaType: entry.mediaType, data: b64("abcd"), names: [] }]
        : [];
    }),
    absent: [],
  };
}

function packagesOn(
  source: PackageSource,
  store: ReturnType<typeof memoryStore> = memoryStore(),
  stale: string[] = [],
  againMs?: number,
) {
  const screens = new Map([
    ["a", { version: "1", url: `${ORIGIN}a.html?v=1` }],
    ["b", { version: "1", url: `${ORIGIN}b.html?v=1` }],
    ["c", { version: "1", url: `${ORIGIN}c.html?v=1` }],
  ]);
  const packages = new ScreenPackages(
    "board",
    source,
    store,
    (id) => screens.get(id) ?? null,
    (id) => stale.push(id),
    undefined,
    againMs,
  );
  return { packages, screens, store };
}

describe("a page laid from the machine", () => {
  it("is laid from the shell only once its document and every file it names are kept, all or nothing", async () => {
    const current = { index: index("s1") };
    const { source, release } = heldSource(current);
    const { packages, screens, store } = packagesOn(source);
    packages.setSeal("s1");
    await settle();
    expect(packages.shellFor("a")).toBeNull();
    packages.want(["a"], []);
    await release();
    expect(packages.shellFor("a")).toBe("https://screens.example.com/shell/abc.html");
    const laid = await packages.packageOf("a");
    // The video and the board's file are read from the address of the moment, never kept.
    expect(laid?.files.map((one) => one.path)).toEqual(["variables.css", "assets/logo.png"]);
    expect(laid?.base).toBe(ORIGIN);
    // A file gone from the machine: nothing is laid from it.
    store.bytes.delete("f:sha-logo");
    expect(await packages.packageOf("a")).toBeNull();
    // A version the board shows that the document kept is not: from its address.
    screens.set("a", { version: "2", url: `${ORIGIN}a.html?v=2` });
    expect(packages.shellFor("a")).toBeNull();
  });

  it("lays nothing from the machine while the index kept is not the one the board names", async () => {
    const current = { index: index("s1") };
    const { source, release } = heldSource(current);
    const { packages } = packagesOn(source);
    packages.setSeal("s1");
    await settle();
    packages.want(["a"], []);
    await release();
    expect(packages.shellFor("a")).not.toBeNull();
    current.index = index("s2", "sha-logo-2");
    packages.setSeal("s2");
    expect(packages.shellFor("a")).toBeNull();
  });
});

describe("the lanes", () => {
  it("asks the screen looked at at once while a read ahead is under way, and the read ahead sends nothing meanwhile", async () => {
    const current = { index: index("s1") };
    const { source, asked, release } = heldSource(current);
    const { packages } = packagesOn(source);
    packages.setSeal("s1");
    await settle();
    packages.want([], ["b", "c"]);
    expect(asked).toEqual([{ kind: "packages", ids: ["b", "c"], ahead: true }]);
    packages.want(["a"], ["b", "c"]);
    expect(asked.at(-1)).toEqual({ kind: "packages", ids: ["a"], ahead: false });
    expect(asked).toHaveLength(2);
    await release();
    expect(packages.shellFor("a")).not.toBeNull();
    expect(packages.shellFor("b")).not.toBeNull();
  });
});

describe("a view that moves", () => {
  it("reads nothing ahead while the view moves, and reads it once the view rests", async () => {
    const current = { index: index("s1") };
    const { source, asked, release } = heldSource(current);
    const { packages } = packagesOn(source);
    packages.setSeal("s1");
    await settle();
    packages.want([], ["b", "c"], false);
    expect(asked).toEqual([]);
    // The screen looked at is asked all the same.
    packages.want(["a"], ["b", "c"], false);
    expect(asked).toEqual([{ kind: "packages", ids: ["a"], ahead: false }]);
    await release();
    packages.want(["a"], ["b", "c"], true);
    expect(asked.at(-1)).toEqual({ kind: "packages", ids: ["b", "c"], ahead: true });
  });
});

describe("an index that changed", () => {
  it("lays again a page whose files changed, and keeps one whose files did not", async () => {
    const current = { index: index("s1") };
    const { source, asked, release } = heldSource(current);
    const stale: string[] = [];
    const { packages } = packagesOn(source, memoryStore(), stale);
    packages.setSeal("s1");
    await settle();
    packages.want(["a"], []);
    await release();
    // A file no page names written: nothing laid again.
    current.index = {
      ...index("s2"),
      files: [
        ...index("s2").files,
        { path: "assets/new.png", sha256: "n", mediaType: "image/png", size: 1 },
      ],
    };
    packages.setSeal("s2");
    await release();
    expect(stale).toEqual([]);
    expect(packages.shellFor("a")).not.toBeNull();
    // The logo it names rewritten: laid again, from its address until the new logo is kept, which
    // the view's lane reads at once.
    current.index = index("s3", "sha-logo-3");
    packages.setSeal("s3");
    await settle();
    await settle();
    expect(stale).toEqual(["a"]);
    expect(packages.shellFor("a")).toBeNull();
    await release();
    expect(asked.at(-1)).toEqual({ kind: "files", ids: ["assets/logo.png"], ahead: false });
    expect(packages.shellFor("a")).not.toBeNull();
  });
});

describe("a read that fails", () => {
  // Held still, the clock lets no pause end: what is sent at once is all that is sent.
  const stopClock = () => setSystemTime(new Date());
  afterEach(() => {
    setSystemTime();
  });

  it("is never sent again at once, however often the view asks, and a screen's reads stop after a few", async () => {
    let sent = 0;
    const source: PackageSource = {
      packages() {
        sent++;
        return Promise.reject(new Error("429"));
      },
      async index() {
        return index("s1");
      },
      files() {
        sent++;
        return Promise.reject(new Error("429"));
      },
    };
    stopClock();
    const { packages } = packagesOn(source, memoryStore(), [], 5);
    packages.setSeal("s1");
    await settle();
    for (let look = 0; look < 20; look++) packages.want(["a"], []);
    await settle();
    expect(sent).toBe(1);
    for (let look = 0; look < 20; look++) packages.want(["a"], []);
    await settle();
    expect(sent).toBe(1);
    // Read again later, a few times, then from its address for the visit.
    setSystemTime();
    await until("the screen left to its address", () => {
      packages.want(["a"], []);
      return !packages.coming("a");
    });
    expect(sent).toBe(3);
    for (let look = 0; look < 20; look++) packages.want(["a"], []);
    await settle();
    expect(sent).toBe(3);
  });

  it("reads an index refused again after a while, a few times at most, and one the board has not caught up with not at all", async () => {
    let read = 0;
    let answer: () => Promise<PackageIndexDTO> = () => Promise.reject(new Error("offline"));
    const source: PackageSource = {
      packages: () => Promise.reject(new Error("unused")),
      index: () => {
        read++;
        return answer();
      },
      files: () => Promise.reject(new Error("unused")),
    };
    stopClock();
    const { packages } = packagesOn(source, memoryStore(), [], 5);
    packages.setSeal("s1");
    for (let look = 0; look < 20; look++) packages.want(["a"], []);
    await settle();
    expect(read).toBe(1);
    setSystemTime();
    await until("the index read a few times", () => read === 3);
    expect(packages.coming("a")).toBe(false);
    // An index whose seal the board does not name yet: read once, then waited for.
    answer = async () => index("s0");
    packages.setSeal("s2");
    await until("the index read", () => read === 4);
    for (let look = 0; look < 20; look++) {
      packages.want(["a"], []);
      await settle();
    }
    expect(read).toBe(4);
  });

  it("reads an asset gone or written since the index from its address, and does not ask it again", async () => {
    const current = { index: index("s1") };
    const asked: (readonly string[])[] = [];
    const source: PackageSource = {
      async packages(ids) {
        return packagesOf(ids);
      },
      async index() {
        return current.index;
      },
      async files(paths) {
        asked.push(paths);
        const answer = filesOf(paths, current.index);
        return {
          // The logo deleted since the index was read; the sheet written again since.
          files: answer.files
            .filter((one) => one.path !== "assets/logo.png")
            .map((one) => ({ ...one, sha256: "sha-vars-2" })),
          absent: paths.filter((path) => path === "assets/logo.png"),
        };
      },
    };
    const { packages } = packagesOn(source);
    packages.setSeal("s1");
    await settle();
    for (let look = 0; look < 10; look++) {
      packages.want(["a"], ["b", "c"]);
      await settle();
    }
    expect(asked).toEqual([["variables.css", "assets/logo.png"]]);
    expect(packages.shellFor("a")).not.toBeNull();
    const laid = await packages.packageOf("a");
    expect(laid?.files).toEqual([]);
  });
});

describe("the store's bound", () => {
  it("past the bound, has the store let the least recently laid go, and lays nothing from what went", async () => {
    const current = { index: index("s1") };
    const { source, release } = heldSource(current);
    const store = memoryStore(() => ({
      documents: [...store.documents.values()].filter((one) => one.screen === "a"),
      files: [],
      weight: 10,
    }));
    const first = packagesOn(source, store);
    first.packages.setSeal("s1");
    await settle();
    first.packages.want(["a"], []);
    await release();
    expect(first.packages.shellFor("a")).not.toBeNull();
    expect(store.trims).toBe(0);
    // Another page kept that weighs the bound: the next visit finds the store past it.
    await store.putDocument(
      { screen: "z", key: "z@1", names: [], size: KEPT_SCREENS_BYTES, used: Date.now() },
      new ArrayBuffer(1),
    );
    const next = packagesOn(source, store);
    next.packages.setSeal("s1");
    await next.packages.opened;
    await settle();
    expect(store.trims).toBe(1);
    expect(next.packages.shellFor("a")).toBeNull();
  });
});
