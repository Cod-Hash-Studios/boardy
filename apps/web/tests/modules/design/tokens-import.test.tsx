import { expect, it } from "bun:test";
import type { DesignTokensDTO, TokensImportedDTO } from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TokensImport } from "@/modules/design/components/tokens-import";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { keepingDesign } from "../../helpers/keep-design";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const l = (key: string, values?: Record<string, string | number>) =>
  t(`design.tokens.import.${key}`, values);
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const CHANGE = "00000000-0000-4000-8000-0000000000d1";
const SHA = "a".repeat(64);
const NEXT = "b".repeat(64);
const IMPORTS = "POST /api/v1/boards/{id}/design-tokens/imports";

const sheet: DesignTokensDTO = {
  sha256: SHA,
  editable: true,
  themes: ["sombre"],
  tokens: [{ name: "--encre", kind: "color", value: "#10241b", themes: {} }],
};
const plan: TokensImportedDTO = {
  id: null,
  sha256: SHA,
  added: [{ name: "--sol", kind: "color", value: "var(--encre)", themes: { sombre: "#000000" } }],
  changed: [{ name: "--encre", kind: "color", theme: null, before: "#10241b", after: "#222222" }],
  ignored: [
    { name: "--logo", theme: null, why: "value" },
    { name: "--pave", theme: "sombre", why: "value" },
    { name: "--titre", theme: null, why: "type" },
  ],
  counts: { added: 501, changed: 1, ignored: 3, same: 2 },
};

/** The dialog open; each import asked answers the next of `answers`, the last of them again and again. */
async function open(...answers: (Partial<TokensImportedDTO> | "REVISION_CHANGED")[]) {
  let at = 0;
  const api: ApiAnswers = {
    [IMPORTS]: () => {
      const answer = answers[Math.min(at++, answers.length - 1)] ?? {};
      return answer === "REVISION_CHANGED"
        ? { error: { code: answer, status: 412, message: "refused" } }
        : { data: success({ ...plan, ...answer }) };
    },
  };
  const calls = installApi(api);
  const left: (string | null)[][] = [];
  const { keep, undone } = keepingDesign();
  renderWithProviders(
    <TokensImport
      boardId={BOARD}
      sheet={sheet}
      keep={keep}
      onImported={(...sheets) => left.push(sheets)}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: l("open") }));
  const dialog = await screen.findByRole("dialog", { name: l("title") });
  return {
    user,
    dialog,
    left,
    undone,
    /** What was asked of the API, in order. */
    sent: () =>
      kept(calls)
        .filter((call) => call.method === "POST")
        .map((call) => call.body),
  };
}
const pasted = (dialog: HTMLElement, text: string) =>
  fireEvent.change(within(dialog).getByRole("textbox", { name: l("paste") }), {
    target: { value: text },
  });

it("DSG-24: a text pasted says what it adds, changes and leaves, and why, before anything is written", async () => {
  const { user, dialog, sent, left, undone } = await open({}, { id: CHANGE, sha256: NEXT });
  pasted(dialog, ":root{--encre:#222}");
  await user.click(within(dialog).getByRole("button", { name: l("see") }));
  const said = within(await within(dialog).findByRole("region", { name: l("plan") }));
  expect(sent()).toEqual([{ text: ":root{--encre:#222}", theme: null }]);

  const added = within(said.getByRole("list", { name: l("added", { count: 501 }) }));
  added.getByText("sol");
  added.getByText("#000000");
  added.getByText(l("more", { count: 500 }), asWritten);
  const changed = said.getByRole("list", { name: l("changed", { count: 1 }) });
  expect(changed.textContent).toMatch(/encre.*#10241b.*#222222/);
  const ignored = said.getByRole("list", { name: l("ignored", { count: 3 }) });
  expect([...ignored.children].map((one) => one.textContent)).toEqual([
    `${l("why.value")}logo, ${l("inTheme", { name: "pave", theme: "sombre" })}`,
    `${l("why.type")}titre`,
  ]);
  said.getByText(l("same", { count: 2 }), asWritten);

  await user.click(within(dialog).getByRole("button", { name: l("submit") }));
  await screen.findByText(l("done", { added: 501, changed: 1 }), asWritten);
  expect(sent()[1]).toEqual({ text: ":root{--encre:#222}", theme: null, sha256: SHA });
  expect(left).toEqual([[SHA, NEXT]]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(screen.getByRole("button", { name: l("undo") }));
  expect(undone).toEqual([CHANGE]);
});

it("DSG-24: a file chosen or dropped is read at once, one too large is not sent", async () => {
  const { dialog, sent } = await open();
  const field = within(dialog).getByRole("textbox", { name: l("paste") });
  const drop = (file: File) =>
    fireEvent.drop(field, { dataTransfer: { types: ["Files"], files: [file] } });
  drop(new File(["x".repeat(DESIGN_LIMITS.importBytes + 1)], "grand.css"));
  expect((await within(dialog).findByRole("alert")).textContent).toBe(l("errors.FILE_TOO_LARGE"));
  expect(sent()).toEqual([]);
  drop(new File([`{"sol":{"$value":"#fff"}}`], "jetons.json"));
  await within(dialog).findByRole("region", { name: l("plan") });
  expect(within(dialog).queryByRole("alert")).toBeNull();
  expect(sent()).toEqual([{ text: `{"sol":{"$value":"#fff"}}`, theme: null }]);
});

it("DSG-24: a file for one theme is shown again for the theme chosen, a new one included", async () => {
  const { user, dialog, sent } = await open();
  pasted(dialog, "--encre:#fff");
  await user.click(within(dialog).getByRole("button", { name: l("see") }));
  await user.click(await within(dialog).findByRole("combobox", { name: l("theme") }));
  const offered = await screen.findAllByRole("option");
  expect(offered.map((one) => one.textContent)).toEqual([
    t("design.tokens.base"),
    "sombre",
    l("newTheme", { theme: "dark" }),
  ]);
  await user.click(screen.getByRole("option", { name: "sombre" }));
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual({ text: "--encre:#fff", theme: "sombre" });
});

it("DSG-24: a sheet written since refuses the import, said beside what it would do now", async () => {
  const again = { sha256: NEXT, counts: { ...plan.counts, added: 7 } };
  const { user, dialog, sent, left } = await open({}, "REVISION_CHANGED", again);
  pasted(dialog, "--encre:#222");
  await user.click(within(dialog).getByRole("button", { name: l("see") }));
  await user.click(await within(dialog).findByRole("button", { name: l("submit") }));
  await within(dialog).findByRole("list", { name: l("added", { count: 7 }) });
  expect(within(dialog).getByRole("alert").textContent).toBe(l("errors.REVISION_CHANGED"));
  expect(left).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: l("submit") }));
  await waitFor(() => expect(sent()).toHaveLength(4));
  expect(sent()[3]).toMatchObject({ sha256: NEXT });
});

it("DSG-24: a text without a token says so where it was pasted, and one with nothing new offers no import", async () => {
  const none = { added: [], changed: [], ignored: [] };
  const { user, dialog } = await open(
    { ...none, counts: { added: 0, changed: 0, ignored: 0, same: 0 } },
    { ...none, counts: { added: 0, changed: 0, ignored: 0, same: 4 } },
  );
  pasted(dialog, "bonjour");
  const see = within(dialog).getByRole("button", { name: l("see") });
  await user.click(see);
  expect((await within(dialog).findByRole("alert")).textContent).toBe(l("nothing"));
  await user.click(see);
  await within(dialog).findByText(l("same", { count: 4 }), asWritten);
  expect(within(dialog).queryByRole("button", { name: l("submit") })).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: l("back") }));
  const field = within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: l("paste") });
  expect(field.value).toBe("bonjour");
});
