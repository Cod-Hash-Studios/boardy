import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { group } from "../../src/frames/commands";
import { landing, settleCommands } from "../../src/frames/homes";
import { keepWhole } from "../../src/frames/whole";
import type { BoardItem } from "../../src/model/board-item";
import { changedFields, withFieldsOf } from "../../src/model/diff";
import { RecordStore, type Source } from "../../src/model/record-store";
import { Editor } from "../../src/tools/editor";
import { SelectTool } from "../../src/tools/select-tool";
import { place, screen, section, shape, snapshot } from "../tools/boards";

type Field = keyof BoardItem;
type Told = {
  readonly id: string;
  readonly item: BoardItem | null;
  readonly fields: Field[] | null;
};
type Sent = {
  readonly source: Source;
  readonly put: readonly { readonly item: BoardItem; readonly fields: Field[] | null }[];
  readonly removed: readonly string[];
};

/**
 * The page as the API keeps it: field by field, the last to come wins, but a place in a section that
 * is gone, or in what it holds itself, is passed over and the truth told. A section removed goes with
 * all it holds; one whose drawing is undone leaves it where the section was.
 */
class Server {
  readonly items = new Map<string, BoardItem>();
  readonly people: Person[] = [];

  hear({ put, removed, source }: Sent): void {
    const told: Told[] = [];
    for (const id of removed) this.#remove(id, source === "history", told);
    for (const { item, fields } of put) {
      const now = this.items.get(item.id);
      if (!now && fields) told.push({ id: item.id, item: null, fields: [] });
      else {
        const next = now && fields ? withFieldsOf(now, item, fields) : item;
        const refused = (fields ?? ["parentId"]).includes("parentId") && !this.#mayHold(next);
        const kept = refused ? (now ?? { ...next, parentId: null }) : next;
        this.items.set(item.id, kept);
        told.push({ id: item.id, item: kept, fields });
      }
    }
    for (const person of this.people) person.inbox.push(told);
  }

  #mayHold(item: BoardItem): boolean {
    for (let at = item.parentId; at !== null; at = this.items.get(at)?.parentId ?? null) {
      if (at === item.id || !this.items.has(at)) return false;
    }
    return true;
  }

  #remove(id: string, releases: boolean, told: Told[]): void {
    const gone = this.items.get(id);
    this.items.delete(id);
    told.push({ id, item: null, fields: [] });
    for (const item of [...this.items.values()].filter(({ parentId }) => parentId === id)) {
      if (!releases) this.#remove(item.id, false, told);
      else {
        const freed = { ...item, parentId: gone?.parentId ?? null };
        this.items.set(item.id, freed);
        told.push({ id: item.id, item: freed, fields: ["parentId"] });
      }
    }
  }
}

class Person {
  readonly store = new RecordStore<BoardItem>();
  readonly inbox: Told[][] = [];
  readonly outbox: Sent[] = [];
  readonly editor: Editor;
  #time = 0;

  constructor(items: readonly BoardItem[], name: string) {
    this.store.transact(() => this.store.put(items), "remote");
    keepWhole(this.store);
    let made = 0;
    this.editor = new Editor({
      store: this.store,
      tools: [new SelectTool()],
      constraints: [landing],
      newId: () => `${name}-${++made}`,
    });
    settleCommands(this.editor);
    // As the app does, which draws at each change: a loop would be walked here.
    this.editor.listen(() => this.editor.interaction);
    this.store.listen(({ added, updated, removed }, source) => {
      if (source === "remote") return;
      const changed = [...updated.values()].map(({ before, after }) => ({
        item: after,
        fields: changedFields(before, after),
      }));
      const put = [...[...added.values()].map((item) => ({ item, fields: null })), ...changed];
      this.outbox.push({ source, put, removed: [...removed.keys()] });
    });
  }

  press(id: string): { x: number; y: number } | null {
    const item = this.store.get(id);
    if (!item || this.editor.board.isLocked(item)) return null;
    this.editor.select([id]);
    this.#time += 1000;
    // Away from the grips of what is selected; named, the press is for it whatever lies over it.
    const at = { x: item.x + item.w / 2, y: item.y + item.h / 2 };
    this.editor.press({ ...this.#at(at.x, at.y), named: id });
    return at;
  }

  drag(id: string, x: number, y: number): void {
    const from = this.press(id);
    if (!from) return;
    this.editor.move(this.#at(from.x + x / 2 + 5, from.y + y / 2 + 5));
    this.drop(from.x + x, from.y + y);
  }

  drop(x: number, y: number): void {
    this.editor.release(this.#at(x, y));
  }

  moveTo(x: number, y: number): void {
    this.editor.move(this.#at(x, y));
  }

  read(): void {
    const told = this.inbox.shift();
    if (!told) return;
    this.store.transact(() => {
      for (const { id, item, fields } of told) {
        const now = this.store.get(id);
        if (!item) this.store.remove([id]);
        else if (!fields) this.store.put([item]);
        else if (now) this.store.put([withFieldsOf(now, item, fields)]);
      }
    }, "remote");
  }

  #at(x: number, y: number) {
    return { view: { x, y }, time: ++this.#time, shift: false, alt: false, command: false };
  }
}

function meeting(items: readonly BoardItem[]) {
  const server = new Server();
  for (const item of items) server.items.set(item.id, item);
  const [one, two] = [new Person(items, "one"), new Person(items, "two")];
  server.people.push(one, two);
  const send = (person: Person) => {
    const sent = person.outbox.shift();
    if (sent) server.hear(sent);
  };
  /** All that one did reaches the other. */
  const hears = (person: Person, from: Person) => {
    while (from.outbox.length > 0) send(from);
    while (person.inbox.length > 0) person.read();
  };
  const settleAll = () => {
    while (one.outbox.length + two.outbox.length + one.inbox.length + two.inbox.length > 0) {
      for (const person of [one, two]) {
        send(person);
        person.read();
      }
    }
  };
  return { server, one, two, send, hears, settleAll };
}

const board = [
  section("a", place(0, 0, 600, 600)),
  section("b", place(1000, 0, 700, 700)),
  section("in", place(100, 100, 300, 300), { parentId: "a" }),
  screen("s", place(150, 150), { parentId: "in" }),
  shape("n", place(450, 450), { parentId: "a" }),
  shape("free", place(2000, 0)),
];

describe("two people at once", () => {
  test("one moves a section, the other takes something out of it: both see the same", () => {
    const { server, one, two, settleAll } = meeting(board);
    one.drag("a", 0, 1000);
    two.drag("s", 1200, 0);
    settleAll();
    expect(snapshot(one.store)).toEqual(snapshot(two.store));
    expect(snapshot(one.store)).toEqual(Object.fromEntries(server.items));
    expect(one.store.get("s")?.parentId).toBe("b");
    expect(one.store.get("in")).toMatchObject({ x: 100, y: 1100, parentId: "a" });
  });

  test("what is put in a section another has in hand comes along", () => {
    const { one, two, hears, settleAll } = meeting(board);
    const from = one.press("a");
    if (!from) throw new Error("Nothing to press");
    one.moveTo(from.x, from.y + 50);
    two.drag("free", -1700, 500);
    expect(two.store.get("free")).toMatchObject({ x: 300, y: 500, parentId: "a" });
    hears(one, two);
    one.drop(from.x, from.y + 1000);
    settleAll();
    expect(one.store.get("free")).toMatchObject({ x: 300, y: 1500, parentId: "a" });
    expect(snapshot(one.store)).toEqual(snapshot(two.store));
  });

  test("each drops a section in the other's: the first stands, and no board ever holds a loop", () => {
    const small = [section("a", place(0, 0, 400, 400)), section("b", place(1000, 0, 410, 400))];
    const { one, two, hears, settleAll } = meeting(small);
    one.drag("a", 1000, 100);
    expect(one.store.get("a")?.parentId).toBe("b");
    // Larger for the other, who made it so.
    two.store.transact(() => two.store.put([section("a", place(0, 0, 500, 500))]));
    two.drag("b", -1000, 50);
    expect(two.store.get("b")?.parentId).toBe("a");
    hears(two, one);
    expect([two.store.get("a")?.parentId, two.store.get("b")?.parentId]).toEqual(["b", null]);
    settleAll();
    expect(snapshot(one.store)).toEqual(snapshot(two.store));
    expect([one.store.get("a")?.parentId, one.store.get("b")?.parentId]).toEqual(["b", null]);
  });

  test("one removes the section the other drops into: what was dropped is back, not lost", () => {
    const { one, two, hears, settleAll } = meeting(board);
    one.editor.remove(["b"]);
    two.drag("s", 1200, 100);
    expect(two.store.get("s")?.parentId).toBe("b");
    hears(two, one);
    expect(two.store.get("s")?.parentId).toBe(null);
    settleAll();
    expect(snapshot(one.store)).toEqual(snapshot(two.store));
    expect(one.store.get("s")?.parentId).toBe("in");
  });

  test("whatever each does and however late they hear of it, both end with the server's board", () => {
    const ids = board.map(({ id }) => id);
    const who = fc.boolean();
    const act = fc.oneof(
      {
        weight: 5,
        arbitrary: fc.record({
          kind: fc.constant("drag" as const),
          who,
          id: fc.constantFrom(...ids),
          x: fc.constantFrom(-1000, -300, 0, 300, 1000),
          y: fc.constantFrom(-300, 0, 200, 900),
        }),
      },
      {
        // Past the hand, which puts no section in a smaller one: loops are to be met often.
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant("into" as const),
          who,
          id: fc.constantFrom("a", "b", "in"),
          into: fc.constantFrom("a", "b", "in"),
        }),
      },
      { weight: 3, arbitrary: fc.record({ kind: fc.constant("send" as const), who }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constant("read" as const), who }) },
      { weight: 1, arbitrary: fc.record({ kind: fc.constant("undo" as const), who }) },
      { weight: 1, arbitrary: fc.record({ kind: fc.constant("redo" as const), who }) },
      { weight: 1, arbitrary: fc.record({ kind: fc.constant("group" as const), who }) },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant("remove" as const),
          who,
          id: fc.constantFrom(...ids),
        }),
      },
    );
    fc.assert(
      fc.property(fc.array(act, { minLength: 2, maxLength: 25 }), (acts) => {
        const { server, one, two, send, settleAll } = meeting(board);
        for (const each of acts) {
          const person = each.who ? one : two;
          if (each.kind === "drag") person.drag(each.id, each.x, each.y);
          else if (each.kind === "into") {
            const { store, editor } = person;
            const item = store.get(each.id);
            const may = store.get(each.into) && !editor.board.withHeld([each.id]).has(each.into);
            if (item && may) {
              editor.step(() => editor.write([{ ...item, parentId: each.into }]));
            }
          } else if (each.kind === "send") send(person);
          else if (each.kind === "read") person.read();
          else if (each.kind === "undo") person.editor.undo();
          else if (each.kind === "redo") person.editor.redo();
          else if (each.kind === "remove") {
            person.editor.step(() => person.editor.remove([each.id]));
          } else {
            person.editor.select(["n", "free"]);
            group(person.editor);
          }
        }
        settleAll();
        const truth = Object.fromEntries(server.items);
        expect(snapshot(one.store)).toEqual(truth);
        expect(snapshot(two.store)).toEqual(truth);
        for (const item of server.items.values()) {
          if (item.parentId !== null) expect(server.items.has(item.parentId)).toBe(true);
        }
        if (acts.every(({ kind }) => kind !== "remove")) expect(server.items.size).toBe(ids.length);
      }),
      { numRuns: 500 },
    );
  });
});
