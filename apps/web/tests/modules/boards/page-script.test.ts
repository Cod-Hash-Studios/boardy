import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import {
  CHANNEL_LIMITS,
  type ScreenCommand,
  type ScreenMessage,
  screenMessageSchema,
} from "@app/types/modules/screens/channel";
import { pageScript } from "../../../../api/src/modules/screens/page-script";

/**
 * The script every screen is served with (`apps/api/src/modules/screens/page-script.ts`), run over a
 * document of its own: what it does of a file written since. It is the API's, and tested here, where
 * there is a DOM. Its window is made of the few names it reads as globals.
 */

const SHA = { was: "a".repeat(64), now: "b".repeat(64) };

/** A file as it is served: each element with its place, the script naming the version. */
function served(body: string, sha: string, head = ""): string {
  let at = 0;
  const placed = body.replace(/<([a-z][a-z0-9]*)/g, (_, tag) => `<${tag} data-cb-at="${++at}"`);
  return `<!doctype html><html><head><script data-boardy="links" data-sha="${sha}"></script>${head}</head><body data-cb-at="0">${placed}</body></html>`;
}
const parsed = (html: string) => new DOMParser().parseFromString(html, "text/html");

const ports: MessagePort[] = [];
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

const settled = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a page reads and writes of what the prototype's screens share. */
interface SharedState {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

/** What a page finds on its window: what its prototype's screens share, and who gives it its frames. */
interface PageWindow {
  boardy?: { state: SharedState };
  requestAnimationFrame?: typeof requestAnimationFrame;
}

/** A page that shows `body`, its file then written as `next`, and the board's end of its channel. */
async function open(
  body: string,
  next = "",
  early?: (state: SharedState) => void,
  own: PageWindow = {},
) {
  const page = parsed(served(body, SHA.was));
  const heard = new Map<string, (event: unknown) => void>();
  const parent = { postMessage: () => {} };
  let changes = 0;
  const globals = {
    document: page,
    parent,
    window: Object.assign(own, { focus: () => {} }),
    dispatchEvent: (event: Event) => {
      if (event.type === "boardy:state") changes++;
    },
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      heard.set(type, listener),
    fetch: async () => new Response(next),
    focus: () => {},
    requestAnimationFrame: own.requestAnimationFrame ?? requestAnimationFrame,
  };
  // The page carries the function's own source: it is run from it, as there.
  new Function(...Object.keys(globals), `(${pageScript})()`)(...Object.values(globals));
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  const said: ScreenMessage[] = [];
  port1.onmessage = (event) => said.push(event.data);
  early?.(own.boardy?.state as SharedState);
  heard.get("message")?.({
    source: parent,
    data: { type: "boardy:port", v: 1 },
    ports: [port2],
  });
  const tell = async (command: ScreenCommand) => {
    port1.postMessage(command);
    await settled();
  };
  const update = async (more: { again?: boolean } = {}) => {
    const url = "https://screens.test/a.html?v=2";
    await tell({ type: "update", n: 1, url, again: false, refused: false, ...more });
    return said.flatMap((one) => (one.type === "updated" ? [one.done] : []));
  };
  const at = (place: number) => page.querySelector(`[data-cb-at="${place}"]`);
  const state = own.boardy?.state as SharedState;
  const hears = (type: string) => heard.get(type)?.({});
  return { page, at, tell, update, said, state, told: () => changes, hears };
}

describe("a page asked to say that it has painted", () => {
  /** A page whose frames wait for the test to give them: its own alone, whatever else asks for one. */
  const held = async () => {
    const frames: FrameRequestCallback[] = [];
    const own = { requestAnimationFrame: (turn: FrameRequestCallback) => frames.push(turn) };
    return { frames, ...(await open("<p>Un toit</p>", "", undefined, own)) };
  };

  it("says so after two frames, once all it loads is there", async () => {
    const { frames, page, tell, said, hears } = await held();
    Object.defineProperty(page, "readyState", { value: "loading", configurable: true });
    await tell({ type: "paint", n: 7, whole: true, stayed: false });
    expect(frames.length).toBe(0);
    Object.defineProperty(page, "readyState", { value: "complete" });
    hears("load");
    // The browser gives a page out of the view none: it says nothing until it comes back.
    for (const asked of [1, 2]) {
      await settled();
      expect([frames.length, said.length]).toEqual([1, 0]);
      frames.shift()?.(asked);
    }
    await until("the page says it has painted", () => said.length === 1);
    expect(said).toEqual([{ v: 1, type: "painted", n: 7 }]);
  });

  it("waits for nothing it still loads, a file that may never come, once a person acts in it", async () => {
    const { frames, page, tell } = await held();
    Object.defineProperty(page, "readyState", { value: "loading", configurable: true });
    await tell({ type: "paint", n: 8, whole: false, stayed: false });
    expect(frames.length).toBe(1);
  });

  it("says so as soon as those frames were given, its images decoded, when it had stayed", async () => {
    const later = spyOn(globalThis, "setTimeout");
    const { frames, tell, said } = await held();
    const answered = async (n: number, stayed: boolean) => {
      await tell({ type: "paint", n, whole: false, stayed });
      later.mockClear();
      frames.shift()?.(1);
      frames.shift()?.(2);
      return later.mock.calls.length;
    };
    expect([await answered(1, false), await answered(2, true)]).toEqual([1, 0]);
    await until("the page says so twice", () => said.length === 2);
    later.mockRestore();
  });
});

describe("a page on a board, whose pointer the board takes back or has just handed it", () => {
  /** What the browser sends for a person's hand, which no script of a page can. */
  const event = (type: string, more: MouseEventInit = {}) => {
    const place = { clientX: 4, clientY: 4 };
    const one = new MouseEvent(type, { bubbles: true, cancelable: true, ...place, ...more });
    return Object.defineProperty(one, "isTrusted", { value: true });
  };
  const glance: ScreenCommand = { type: "glance", on: true, edit: true, at: null };

  it("plays a press made before it heard that it has the pointer, and shows none of it to the page", async () => {
    const { page, at, tell, said } = await open("<button>Continuer</button>");
    page.elementsFromPoint = () => [at(1) as Element];
    await tell({ type: "paint", n: 1, whole: true, stayed: false });
    const seen: string[] = [];
    const press = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
    for (const type of press) at(1)?.addEventListener(type, () => seen.push(type));
    const events = press.map((type) => event(type));
    for (const one of events) at(1)?.dispatchEvent(one);
    await settled();
    expect(said).toEqual([]);
    await tell(glance);
    expect(said.map(({ type }) => type)).toContain("picked");
    expect(seen).toEqual([]);
    expect(events.every(({ defaultPrevented }) => defaultPrevented)).toBe(true);
  });

  it("tells once that the pointer moved from where it was handed to it, for good and not a tremble", async () => {
    const { at, tell, said } = await open("<p>Un toit</p>");
    await tell({ type: "scale", scale: 2 });
    await tell({ ...glance, edit: false, at: { x: 4, y: 4 } } as ScreenCommand);
    const moved = async (clientX: number) => {
      at(0)?.dispatchEvent(event("pointermove", { clientX }));
      await settled();
      return said.filter(({ type }) => type === "moved").length;
    };
    expect([await moved(8), await moved(10), await moved(90)]).toEqual([0, 1, 1]);
  });

  it("leaves a page the presses its own scripts make, and takes no drag made before that word for a click", async () => {
    const { page, at, tell, said } = await open("<button>Continuer</button>");
    page.elementsFromPoint = () => [at(1) as Element];
    await tell({ type: "paint", n: 1, whole: true, stayed: false });
    const button = at(1) as HTMLElement;
    const heard: string[] = [];
    for (const type of ["pointerdown", "click"])
      button.addEventListener(type, () => heard.push(type));
    button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    button.click();
    expect(heard).toEqual(["pointerdown", "click"]);
    const picks = () => said.filter(({ type }) => type === "picked").length;
    for (const endsBefore of [true, false]) {
      button.dispatchEvent(event("pointerdown"));
      if (endsBefore) button.dispatchEvent(event("pointerup", { clientX: 40 }));
      await tell(glance);
      if (!endsBefore) button.dispatchEvent(event("pointerup", { clientX: 40 }));
      await settled();
      expect(picks()).toBe(0);
      await tell({ ...glance, on: false });
    }
    // Nor does a script end the press a person holds.
    await tell(glance);
    button.dispatchEvent(event("pointerdown"));
    button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 4, clientY: 4 }));
    await settled();
    expect(picks()).toBe(0);
    button.dispatchEvent(event("pointerup"));
    await settled();
    expect(picks()).toBe(1);
  });

  it("leaves the presses to a page in use, and to one that no board laid", async () => {
    for (const isUsed of [true, false]) {
      const { at, tell } = await open("<button>Continuer</button>");
      if (isUsed) {
        await tell(glance);
        await tell({ type: "glance", on: false });
        await tell({ type: "use", on: true });
      }
      const seen: string[] = [];
      for (const type of ["pointerdown", "click"])
        at(1)?.addEventListener(type, () => seen.push(type));
      for (const type of ["pointerdown", "pointerup", "click"]) at(1)?.dispatchEvent(event(type));
      expect(seen).toEqual(["pointerdown", "click"]);
    }
  });

  it("hands on the wheel it is given once the board took the pointer back", async () => {
    const { page, tell, said } = await open("<p>Un</p>");
    await tell(glance);
    await tell({ type: "glance", on: false });
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 40 });
    page.body.dispatchEvent(wheel);
    await settled(30);
    expect(said.flatMap((one) => (one.type === "wheel" ? [one.dy] : []))).toEqual([40]);
    expect(wheel.defaultPrevented).toBe(true);
  });
});

describe("a page whose file was written since", () => {
  it("takes a word changed in place, every other element left as it was", async () => {
    const { page, at, update } = await open(
      "<h1>Un toit</h1><p>Du bois</p><input>",
      served("<h1>Un toit</h1><p>De la pierre</p><input>", SHA.now),
    );
    const [title, words, field] = [at(1), at(2), at(3)];
    (field as HTMLInputElement).value = "typed";
    expect(await update()).toEqual([true]);
    expect(at(2)?.textContent).toBe("De la pierre");
    expect([at(1) === title, at(2) === words, at(3) === field]).toEqual([true, true, true]);
    expect((at(3) as HTMLInputElement).value).toBe("typed");
    expect(page.querySelector("script")?.getAttribute("data-sha")).toBe(SHA.now);
  });

  it("has the file's places after it, whatever left, came or changed order", async () => {
    const blocks = ["<h1>A</h1>", "<p>B</p>", "<div><p>C</p><p>D</p></div>", "<p>E</p>"];
    const orders: string[][] = [[]];
    for (const block of blocks)
      for (const order of [...orders])
        for (let i = 0; i <= order.length; i++)
          orders.push([...order.slice(0, i), block, ...order.slice(i)]);
    // Every choice of them in every order, each from the one before it and from them all.
    expect(orders).toHaveLength(65);
    const wrong: string[] = [];
    for (const [index, order] of orders.entries())
      for (const from of [blocks, orders[index - 1] ?? []]) {
        const next = served([...order, "<p>new</p>"].join(""), SHA.now);
        const { page, update } = await open(from.join(""), next);
        const [isDone] = await update();
        if (!isDone || page.body.outerHTML !== parsed(next).body.outerHTML)
          wrong.push(`${from.join("")} -> ${order.join("")}`);
      }
    expect(wrong).toEqual([]);
  });

  it("keeps the element that says the same as another comes before it", async () => {
    const { at, update } = await open(
      "<p>Un</p><p>Deux</p>",
      served("<p>Zero</p><p>Un</p><p>Deux</p>", SHA.now),
    );
    const [first, second] = [at(1), at(2)];
    await update();
    expect([at(2) === first, at(3) === second]).toEqual([true, true]);
  });

  it("is laid again where a script may have changed it, a sheet came, or the board says so", async () => {
    const plain = served("<p>Deux</p>", SHA.now);
    const scripted = await open("<p>Un</p><script>1</script>", plain);
    expect(await scripted.update()).toEqual([false]);
    const pressed = await open("<p onclick='go()'>Un</p>", plain);
    expect(await pressed.update()).toEqual([false]);
    const sheet = '<link rel="stylesheet" href="variables.css?v=2">';
    const dressed = await open("<p>Un</p>", served("<p>Deux</p>", SHA.now, sheet));
    expect(await dressed.update()).toEqual([false]);
    const told = await open("<p>Un</p>", plain);
    expect(await told.update({ again: true })).toEqual([false]);
    // The same file: what changed is something it loads.
    const same = await open("<p>Un</p>", served("<p>Un</p>", SHA.was));
    expect(await same.update()).toEqual([false]);
    expect(same.at(1)?.textContent).toBe("Un");
  });

  it("keeps the words being typed, and leaves only once they are said", async () => {
    const typing = async (next: string) => {
      const opened = await open("<h1>Titre</h1><p>Un</p>", served(next, SHA.now));
      await opened.tell({ type: "glance", on: true, edit: true, at: null });
      await opened.tell({ type: "pick", sha256: SHA.was, at: [2] });
      const enter = { key: "Enter", bubbles: true, cancelable: true };
      opened.page.dispatchEvent(new KeyboardEvent("keydown", enter));
      const words = opened.at(2) as HTMLElement;
      expect(words.getAttribute("contenteditable")).toBe("true");
      words.textContent = "Un toit";
      return { ...opened, words };
    };
    const kept = await typing("<h1>Autre</h1><p>Un</p>");
    expect(await kept.update()).toEqual([true]);
    expect([kept.at(1)?.textContent, kept.at(2)?.textContent]).toEqual(["Autre", "Un toit"]);
    expect(kept.at(2) === kept.words).toBe(true);
    // Its element left the file: the page answers once the words are handed over.
    const lost = await typing("<h1>Titre</h1>");
    expect(await lost.update()).toEqual([]);
    expect(lost.words.textContent).toBe("Un toit");
    await lost.tell({ type: "unpick" });
    expect(lost.said.filter((one) => one.type === "edits")).toMatchObject([
      { sha256: SHA.was, edits: [{ kind: "text", at: 2, text: "Un toit" }] },
    ]);
  });

  it("hands the board the palette's chord, the words typed kept, but in use", async () => {
    const { page, at, tell, said } = await open("<h1>Titre</h1><p>Un</p>");
    const chord = () => {
      const command = { key: "k", metaKey: true, bubbles: true, cancelable: true };
      const event = new KeyboardEvent("keydown", command);
      page.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const asked = () => said.filter(({ type }) => type === "palette").length;
    // Seen alone, or played, its keys are its own.
    expect(chord()).toBe(false);
    // Read on a board by who may not edit.
    await tell({ type: "glance", on: true, edit: false, at: null });
    expect(chord()).toBe(true);
    await settled();
    expect(asked()).toBe(1);
    await tell({ type: "glance", on: true, edit: true, at: null });
    await tell({ type: "pick", sha256: SHA.was, at: [2] });
    page.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    (at(2) as HTMLElement).textContent = "Deux";
    expect(chord()).toBe(true);
    await settled();
    expect(asked()).toBe(2);
    expect(said.filter((one) => one.type === "edits")).toMatchObject([
      { edits: [{ kind: "text", at: 2, text: "Deux" }] },
    ]);
    await tell({ type: "use", on: true });
    expect(chord()).toBe(false);
    await settled();
    expect(asked()).toBe(2);
  });

  it("wears a value tried and takes it off as the file comes", async () => {
    const { at, tell, update } = await open(
      '<p style="color: red">Un</p>',
      served('<p style="color: blue">Un</p>', SHA.now),
    );
    const colour = () => (at(1) as HTMLElement).style.color;
    await tell({ type: "preview", sha256: SHA.was, at: [1], values: { color: "green" } });
    expect(colour()).toBe("green");
    // A place of another version of the file is nobody's.
    await tell({ type: "preview", sha256: SHA.was, at: [1], values: null });
    await tell({ type: "preview", sha256: SHA.now, at: [1], values: { color: "green" } });
    expect(colour()).toBe("red");
    await tell({ type: "preview", sha256: SHA.was, at: [1], values: { color: "green" } });
    await update();
    expect(colour()).toBe("blue");
  });
});

describe("a link of a page", () => {
  it("PRO-14, PRO-15: says the screen it names, how it takes its place or where it lies, and closes the page laid over", async () => {
    const { page, said } = await open(
      `<a href="panier.html" data-cb-over="right" data-cb-transition="${"x".repeat(9000)}">Panier</a>
       <a href="compte.html?de=1" data-cb-transition="push">Compte</a>
       <a href="https://ailleurs.test/">Ailleurs</a>
       <button type="button" data-cb-close><b>Fermer</b></button>`,
      "",
    );
    for (const pressed of page.querySelectorAll<HTMLElement>("a, b")) pressed.click();
    await settled();
    expect(said).toEqual([
      {
        v: 1,
        type: "open",
        path: "panier.html",
        over: "right",
        transition: "x".repeat(20) as never,
      },
      { v: 1, type: "open", path: "compte.html", over: undefined, transition: "push" },
      { v: 1, type: "close" },
    ]);
  });
});

describe("what the screens of a prototype share", () => {
  /** What it wrote, once it said so `times` times. */
  const written = async (said: ScreenMessage[], times: number) => {
    const states = () => said.flatMap((one) => (one.type === "state" ? [one] : []));
    await until("the page's words", () => states().length >= times, { intervalMs: 5 });
    return states();
  };

  it("PRO-16: is written at once in the page, told once for all its changes, those taken out first, and shown again by its event", async () => {
    const { state, said, tell, told } = await open("<p>Panier</p>");
    await tell({ type: "state", seen: 0, values: { cart: "[1]" } });
    expect([state.get("cart"), state.get("name"), told()]).toEqual([[1], undefined, 1]);
    for (let count = 1; count <= 500; count++) state.set("count", count);
    state.set("cart", undefined);
    expect([state.get("count"), state.get("cart")]).toEqual([500, undefined]);
    expect(await written(said, 2)).toEqual([
      { v: 1, type: "state", n: 1, changes: { cart: null } },
      { v: 1, type: "state", n: 2, changes: { count: "500" } },
    ]);
    expect(told()).toBe(2);
    // The same value again is no change.
    state.set("count", 500);
    state.set("end", true);
    expect((await written(said, 3)).slice(2)).toEqual([
      { v: 1, type: "state", n: 3, changes: { end: "true" } },
    ]);
  });

  it("PRO-16: takes what the others wrote, and keeps what it wrote since", async () => {
    const { state, said, tell } = await open("<p>Panier</p>");
    await tell({ type: "state", seen: 0, values: {} });
    state.set("count", 1);
    await written(said, 1);
    state.set("count", 2);
    // The answer to its first word, while its second is on its way.
    await tell({ type: "state", seen: 1, values: { count: "1", name: '"Ada"' } });
    expect([state.get("count"), state.get("name")]).toEqual([2, "Ada"]);
    await written(said, 2);
    await tell({ type: "state", seen: 1, values: { count: "1" } });
    expect(state.get("count")).toBe(2);
    await tell({ type: "state", seen: 2, values: { count: "7", broken: "{" } });
    expect([state.get("count"), state.get("broken")]).toEqual([7, undefined]);
  });

  it("PRO-16: what it sets as it loads gives way to what the session holds", async () => {
    const { state, said, tell } = await open("<p>Panier</p>", "", (own) => {
      own.set("count", 0);
      own.set("theme", "light");
    });
    await tell({ type: "state", seen: 0, values: { count: "3" } });
    expect([state.get("count"), state.get("theme")]).toEqual([3, "light"]);
    expect((await written(said, 1)).map(({ changes }) => changes)).toEqual([{ theme: '"light"' }]);
  });

  it("PRO-16: takes the place of a `var boardy` of the page's own, which no one defines again", async () => {
    const own = Object.defineProperty({}, "boardy", {
      value: { state: { get: () => "its own", set: () => {} } },
      writable: true,
      enumerable: true,
      configurable: false,
    });
    const { state, tell } = await open("<p>Panier</p>", "", undefined, own);
    await tell({ type: "state", seen: 0, values: { cart: "[1]" } });
    expect(state.get("cart")).toEqual([1]);
  });

  it("PRO-16: refuses what is past its bounds as the browser's storage does", async () => {
    const { state, said, tell } = await open("<p>Panier</p>");
    await tell({ type: "state", seen: 0, values: {} });
    expect(() => state.set("long", "x".repeat(CHANNEL_LIMITS.state))).toThrow(RangeError);
    expect(() => state.set("__proto__", 1)).toThrow(RangeError);
    for (let n = 0; n < CHANNEL_LIMITS.stateKeys; n++) state.set(`k${n}`, n);
    expect(() => state.set("more", 1)).toThrow(RangeError);
    expect([state.get("k0"), state.get("more")]).toEqual([0, undefined]);
    const [one] = await written(said, 1);
    expect(screenMessageSchema.safeParse(one).success).toBe(true);
  });
});

describe("a pinch over a page, as Safari tells a trackpad's", () => {
  /** WebKit's own event: how much the page would grow since the fingers came down. */
  const gesture = (type: string, scale: number) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      scale,
      clientX: 40,
      clientY: 60,
    });

  it("is the board's, handed as the wheel with Ctrl held other browsers send", async () => {
    const { page, said } = await open("<p>Un</p>");
    const events = [
      gesture("gesturestart", 1),
      gesture("gesturechange", 1.5),
      gesture("gesturechange", 3),
      gesture("gesturestart", 1),
      gesture("gesturechange", 0.5),
    ];
    for (const event of events) {
      page.body.dispatchEvent(event);
      await settled(30);
    }
    expect(events.every(({ defaultPrevented }) => defaultPrevented)).toBe(true);
    const wheels = said.flatMap((one) => (one.type === "wheel" ? [one] : []));
    expect(wheels.map(({ dy }) => Math.exp(-dy / 100).toFixed(2))).toEqual([
      "1.50",
      "2.00",
      "0.50",
    ]);
    expect(wheels[0]).toMatchObject({ x: 40, y: 60, dx: 0, mode: 0, ctrl: true });
    expect(wheels.every((one) => screenMessageSchema.safeParse(one).success)).toBe(true);
  });
});

it("PRO-28: on show in the player, says where it stands, once for each place; on a board, never", async () => {
  const { tell, said, hears } = await open("<p>Un toit</p>");
  const stands = () => said.filter(({ type }) => type === "stands");
  hears("scroll");
  await settled();
  expect(stands()).toEqual([]);
  await tell({ type: "enter", back: true });
  expect(stands()).toHaveLength(1);
  expect(stands()[0]).toMatchObject({ at: { x: 0, y: 0, w: innerWidth } });
  await tell({ type: "scale", scale: 1 });
  expect(stands()).toHaveLength(1);
});
