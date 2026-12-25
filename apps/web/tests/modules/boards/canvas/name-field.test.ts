import { afterEach, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { BoardItem, Section } from "@app/canvas/model/board-item";
import { RecordStore } from "@app/canvas/model/record-store";
import { NameField } from "../../../../src/modules/boards/canvas/name-field";

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

function setUp() {
  const host = document.createElement("div");
  host.tabIndex = 0;
  document.body.append(host);
  const store = new RecordStore<BoardItem>();
  const section: Section = {
    ...{ id: "flow", typeName: "section", name: "Flow", parentId: null, color: null },
    ...{ x: 100, y: 100, w: 500, h: 400 },
  };
  store.transact(() => store.put([section]), "remote");
  const { editor, close } = openEditor({
    store,
    newId: () => "new",
    names: { zone: "Zone", section: "Section" },
  });
  let closed = 0;
  const field = new NameField(section, {
    ...{ host, editor, label: "Name" },
    nameOf: () => ({ place: null, fill: "#eeeeee", ink: "#000000" }),
    onClose: () => closed++,
  });
  const input = host.querySelector("input");
  if (!input) throw new Error("No name is typed");
  closing.push(() => {
    field.close();
    close();
    host.remove();
  });
  const enter = (name: string, key = "Enter") => {
    input.value = name;
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  };
  const named = () => {
    const item = store.get("flow");
    return item?.typeName === "section" ? item.name : null;
  };
  return { host, editor, store, field, enter, named, closed: () => closed };
}

test("a name typed is the section's, once, and undone at once", () => {
  const { host, editor, enter, named, closed } = setUp();
  enter(" Sign up ");
  expect([named(), closed(), host.childElementCount]).toEqual(["Sign up", 1, 0]);
  expect(document.activeElement === host).toBe(true);
  editor.history.undo();
  expect(named()).toBe("Flow");
});

test("a key let go in the field is told to the page, which waits for it to write", () => {
  const { host } = setUp();
  let heard = 0;
  const hear = () => heard++;
  window.addEventListener("keyup", hear);
  host
    .querySelector("input")
    ?.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
  window.removeEventListener("keyup", hear);
  expect(heard).toBe(1);
});

test("Escape keeps it too, and one that says nothing is not a name", () => {
  const kept = setUp();
  kept.enter("Kept", "Escape");
  const emptied = setUp();
  emptied.enter("  ");
  expect([kept.named(), emptied.named()]).toEqual(["Kept", "Flow"]);
});

test("a section someone else removed meanwhile does not come back by its name", () => {
  const { store, field, named, closed } = setUp();
  store.transact(() => store.remove(["flow"]), "remote");
  field.place();
  expect([named(), closed()]).toEqual([null, 1]);
});
