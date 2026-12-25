import { expect, it } from "bun:test";
import type { ComponentDTO } from "@app/types/modules/design/dto";
import type { ComponentChangeInput } from "@app/types/modules/design/inputs";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { PageSteps } from "@/modules/boards/components/element-steps";
import { useDesignSteps } from "@/modules/boards/components/use-design-steps";
import { History } from "@/modules/boards/engine/history";
import { ComponentSettings } from "@/modules/design/components/component-settings";
import { TokensImport } from "@/modules/design/components/tokens-import";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

/** The design changed from the board's panels, undone with the page's gestures (BRD-61). */

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const CHANGES = "POST /api/v1/boards/{id}/components/{name}/changes";
const IMPORTS = "POST /api/v1/boards/{id}/design-tokens/imports";
const UNDO = "POST /api/v1/design-changes/{id}/undo";
const sha = (version: string) => version.repeat(64);

const SCREEN = "00000000-0000-4000-8000-0000000000c1";
const bouton: ComponentDTO = {
  path: "parts/bouton.html",
  name: "bouton",
  settings: [{ name: "ton", values: ["vif", "doux"], default: "vif", once: [] }],
  states: [],
  slots: [],
  words: false,
  code: null,
  faults: [],
  url: "https://screens.test/b/t/~bouton.html?v=1",
  screens: [{ id: SCREEN, pageId: SCREEN, path: "accueil.html", title: "Accueil" }],
};

/** A project whose files change as the API's do: each write leaves its next version, undone it is back. */
function board(more: ApiAnswers = {}) {
  const at = new Map([
    ["accueil.html", "a"],
    ["parts/bouton.html", "b"],
  ]);
  const made: { path: string; from: string; to: string }[] = [];
  const asked: string[] = [];
  const calls = installApi({
    "GET /api/v1/boards/{id}/components": () => ({ data: success({ components: [bouton] }) }),
    "GET /api/v1/boards/{id}/components/{name}": () => ({
      data: success({
        html: "<button></button>",
        sha256: sha(at.get("parts/bouton.html") ?? ""),
        uses: [
          {
            path: "accueil.html",
            sha256: sha(at.get("accueil.html") ?? ""),
            title: "Accueil",
            screenId: SCREEN,
            pageId: SCREEN,
            at: 3,
            settings: {},
            state: null,
            words: null,
          },
        ],
      }),
    }),
    [CHANGES]: ({ body }) => {
      const input = body as ComponentChangeInput;
      const path = input.where === "here" ? input.path : "parts/bouton.html";
      const from = at.get(path) ?? "";
      asked.push(`${path} ${input.sha256[0]}`);
      if (input.sha256 !== sha(from))
        return { error: { code: "REVISION_CHANGED", status: 412, message: "changed" } };
      const to = from === "a" || from === "b" ? from.toUpperCase() : "9";
      at.set(path, to);
      made.push({ path, from, to });
      const id = `00000000-0000-4000-8000-00000000000${made.length}`;
      return { data: success({ id, files: [path], sha256: sha(to) }) };
    },
    [UNDO]: ({ path: address }) => {
      const change = made[Number(address.match(/(\d)\/undo$/)?.[1]) - 1];
      if (!change) throw new Error("No such change");
      asked.push(`~${change.path}`);
      const isThere = at.get(change.path) === change.to;
      if (isThere) at.set(change.path, change.from);
      const [files, left] = isThere ? [[change.path], []] : [[], [change.path]];
      return { data: success({ files, kept: left }) };
    },
    ...more,
  });
  return { at, asked, calls };
}

function Panels() {
  const [steps] = useState(() => new PageSteps(new History("page")));
  const { keep, takeBack } = useDesignSteps(BOARD, {
    steps,
    landing: () => () => {},
    picked: null,
  });
  const door = { undo: async () => {}, redo: async () => {} };
  const take: Parameters<PageSteps["undo"]>[1] = async (step) =>
    "asked" in step ? takeBack()(step) : null;
  return (
    <>
      <button type="button" onClick={() => void steps.undo(door, take)}>
        ⌘Z
      </button>
      <button type="button" onClick={() => void steps.redo(door, take)}>
        ⇧⌘Z
      </button>
      <ComponentSettings
        boardId={BOARD}
        name="bouton"
        use={{ path: "accueil.html", at: 3 }}
        keep={keep}
      />
      <TokensImport
        boardId={BOARD}
        sheet={{ sha256: null, editable: true, themes: [], tokens: [] }}
        keep={keep}
      />
    </>
  );
}

function open(more?: ApiAnswers) {
  const world = board(more);
  renderWithProviders(<Panels />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  const user = userEvent.setup();
  const press = (name: string) => user.click(screen.getByRole("button", { name }));
  return {
    ...world,
    user,
    press,
    set: async (value: string) => {
      await user.click(await screen.findByRole("combobox", { name: "Ton" }));
      await user.click(await screen.findByRole("option", { name: value }));
    },
  };
}

it("BRD-61, DSG-12: a component set in one place, then everywhere, goes back and comes again in turn", async () => {
  const { at, asked, press, set } = open();
  const versions = () => [...at.values()].join("");
  await set("doux");
  await waitFor(() => expect(versions()).toBe("Ab"));
  await press(t("design.component.where.everywhere", { count: 1 }));
  await set("doux");
  await waitFor(() => expect(versions()).toBe("AB"));
  await press("⌘Z");
  await waitFor(() => expect(versions()).toBe("Ab"));
  await press("⌘Z");
  await waitFor(() => expect(versions()).toBe("ab"));
  await press("⇧⌘Z");
  await press("⇧⌘Z");
  await waitFor(() => expect(versions()).toBe("AB"));
  await press("⌘Z");
  await waitFor(() => expect(versions()).toBe("Ab"));
  expect(asked).toEqual([
    "accueil.html a",
    "parts/bouton.html b",
    "~parts/bouton.html",
    "~accueil.html",
    "accueil.html a",
    "parts/bouton.html b",
    "~parts/bouton.html",
  ]);
});

it("BRD-61, DSG-12: taken back from its sentence, a change is no longer ⌘Z's", async () => {
  const { at, asked, press, set } = open();
  await set("doux");
  await press(await screen.findByText(t("design.component.undo")).then((one) => one.textContent));
  await waitFor(() => expect(at.get("accueil.html")).toBe("a"));
  await press("⌘Z");
  await press("⇧⌘Z");
  await waitFor(() => expect(asked).toEqual(["accueil.html a", "~accueil.html", "accueil.html a"]));
});

it("BRD-61, DSG-12: a component someone else wrote since stays theirs, and it is said", async () => {
  const { at, asked, press, set } = open();
  await set("doux");
  await waitFor(() => expect(at.get("accueil.html")).toBe("A"));
  at.set("accueil.html", "7");
  await press("⌘Z");
  await screen.findByText(t("boards.board.element.changedSince", { what: "screen" }), asWritten);
  await press("⌘Z");
  await press("⇧⌘Z");
  expect(at.get("accueil.html")).toBe("7");
  expect(asked).toEqual(["accueil.html a", "~accueil.html"]);
});

it("BRD-61, DSG-24: the tokens of a project's first sheet, taken back, come again over the empty one left", async () => {
  const l = (key: string, values?: Record<string, number>) =>
    t(`design.tokens.import.${key}`, values);
  const empty = new Bun.CryptoHasher("sha256").update("").digest("hex");
  let left: string | null = null;
  const counts = { added: 1, changed: 2, ignored: 0, same: 0 };
  const { calls, user, press } = open({
    [IMPORTS]: ({ body }) => {
      const { sha256 } = body as { sha256?: string | null };
      if (sha256 !== undefined && sha256 !== left)
        return { error: { code: "REVISION_CHANGED", status: 412, message: "changed" } };
      const isShown = sha256 === undefined;
      if (!isShown) left = sha("c");
      return {
        data: success({
          id: isShown ? null : BOARD,
          sha256: left,
          added: [{ name: "--sol", kind: "color" as const, value: "#fff", themes: {} }],
          changed: [],
          ignored: [],
          counts,
        }),
      };
    },
    [UNDO]: () => {
      left = empty;
      return { data: success({ files: ["variables.css"], kept: [] }) };
    },
  });
  await press(l("open"));
  const dialog = within(await screen.findByRole("dialog", { name: l("title") }));
  await user.type(dialog.getByRole("textbox", { name: l("paste") }), "--sol:#fff");
  await user.click(dialog.getByRole("button", { name: l("see") }));
  await user.click(await dialog.findByRole("button", { name: l("submit") }));
  await screen.findByText(l("done", { added: 1, changed: 2 }), asWritten);
  await press("⌘Z");
  await waitFor(() => expect(left).toBe(empty));
  await press("⇧⌘Z");
  await waitFor(() => expect(left).toBe(sha("c")));
  const bases = kept(calls)
    .filter((call) => call.path.endsWith("/imports"))
    .map((call) => (call.body as { sha256?: string | null }).sha256);
  expect(bases).toEqual([undefined, null, empty]);
});
