import { expect, it, spyOn } from "bun:test";
import type { PageChangesResultDTO } from "@app/types/modules/boards/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { toast } from "@/components/ui/toast";
import { setAsideEntries, useSetAsideToast } from "@/modules/boards/components/use-set-aside-toast";
import { useUndoToast } from "@/modules/boards/components/use-undo-toast";
import type { Label } from "@/modules/boards/engine/history";
import type { PageSnapshot } from "@/modules/boards/engine/page-store";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/**
 * BRD-29 to BRD-33: one
 * sentence with the count of the things set aside, summed over the answers since my last gesture,
 * said in the undo's and the removal's toast, and gone at my next gesture, never on a timer.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ZONE, SECTION, SCREEN, LOOSE, NOTE] = [1, 2, 3, 4, 5].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
const snapshot = {
  pageId: id(9),
  revision: 1,
  nodes: new Map([
    [ZONE, { id: ZONE, kind: "zone", parentId: null, name: "Accueil", object: null }],
    [SECTION, { id: SECTION, kind: "section", parentId: ZONE, name: "", object: null }],
    [
      NOTE,
      { id: NOTE, kind: "object", parentId: null, name: "", object: { kind: "note", text: "" } },
    ],
  ]),
  screens: new Map([
    [SCREEN, { id: SCREEN, parentId: SECTION, name: "Panier" }],
    [LOOSE, { id: LOOSE, parentId: null, name: "Compte" }],
    [id(6), { id: id(6), parentId: null, name: "Profil" }],
  ]),
} as unknown as PageSnapshot;

type Skipped = PageChangesResultDTO["skipped"];
const changed = (one: string): Skipped[number] => ({ id: one, reason: "changed", facet: "place" });

const ids = (entries: Skipped) => entries.map((one) => one.id);

it("folds what a container set aside carried into it: its own change", () => {
  expect(
    ids(setAsideEntries([changed(ZONE), changed(SECTION), changed(SCREEN)], snapshot)),
  ).toEqual([ZONE]);
  expect(
    ids(setAsideEntries([changed(SECTION), changed(SCREEN), changed(LOOSE)], snapshot)),
  ).toEqual([SECTION, LOOSE]);
});

it("keeps the work of another since my read, not `bounds` nor my own create already there", () => {
  const reasons: Skipped = [
    { id: id(11), reason: "changed", facet: "look" },
    { id: id(12), reason: "gone" },
    { id: id(13), reason: "cycle" },
    { id: id(14), reason: "too_deep" },
    { id: id(15), reason: "other_page" },
    { id: id(16), reason: "page_full" },
    { id: id(17), reason: "bounds" },
    { id: id(18), reason: "exists" },
    { id: id(19), reason: "held" },
  ];
  expect(ids(setAsideEntries(reasons, snapshot))).toEqual([11, 12, 13, 14, 15, 16].map(id));
});

const shown: ReadonlySet<string>[] = [];

function Probe({
  answers,
  undone = [],
  deleted = {},
}: {
  answers: Skipped[];
  undone?: string[];
  deleted?: Record<string, Label>;
}) {
  const setAside = useSetAsideToast((ids) => void (shown as ReadonlySet<string>[]).push(ids));
  const say = useUndoToast();
  return (
    <>
      {answers.map((skipped, n) => (
        <button
          key={String(n)}
          type="button"
          onClick={() =>
            setAside.answered(
              skipped,
              snapshot,
              (one) => undone.includes(one),
              (one) => deleted[one],
            )
          }
        >
          {`answer ${n}`}
        </button>
      ))}
      <button type="button" onClick={() => setAside.gesture()}>
        gesture
      </button>
      <button
        type="button"
        onClick={() =>
          say({ kind: "skipped", skips: [{ label: { name: "A", kind: "screen" }, gone: false }] })
        }
      >
        undo skip
      </button>
    </>
  );
}

const region = () => screen.findByRole("region", { name: t("common.ui.notifications") });
const toastOf = async (text: string) =>
  (await within(await region()).findByText(text)).closest("[data-slot=toast]") as HTMLElement;

const ONE = "Your change to “Compte” was set aside: someone else touched it meanwhile.";

it("BRD-30: one thing set aside, by its name, no agreement to get wrong", async () => {
  renderWithProviders(<Probe answers={[[changed(LOOSE)]]} />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(await toastOf(ONE)).not.toBeNull();
});

it("one thing with no name, by its kind; a zone by its name; two changes of one thing", async () => {
  renderWithProviders(
    <Probe
      answers={[
        [changed(NOTE)],
        [changed(ZONE)],
        [changed(LOOSE), { ...changed(LOOSE), facet: "look" }],
      ]}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(
    await toastOf("Your change to the note was set aside: someone else touched it meanwhile."),
  ).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "gesture" }));
  await userEvent.click(screen.getByRole("button", { name: "answer 1" }));
  expect(
    await toastOf("Your change to “Accueil” was set aside: someone else touched it meanwhile."),
  ).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "gesture" }));
  await userEvent.click(screen.getByRole("button", { name: "answer 2" }));
  expect(
    await toastOf("Your 2 changes to “Compte” were set aside: someone else touched it meanwhile."),
  ).not.toBeNull();
});

it("several things: the count and the things, by their kind when they share one", async () => {
  renderWithProviders(
    <Probe answers={[[changed(LOOSE), changed(id(6)), { ...changed(id(6)), facet: "look" }]]} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(
    await toastOf("3 changes set aside on 2 screens: someone else touched them meanwhile."),
  ).not.toBeNull();
});

it("“Show” selects the things set aside and fits the view on them", async () => {
  shown.length = 0;
  renderWithProviders(<Probe answers={[[changed(LOOSE), changed(NOTE)]]} />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  const sentence = await toastOf(
    "2 changes set aside on 2 items: someone else touched them meanwhile.",
  );
  await userEvent.click(within(sentence).getByRole("button", { name: "Show" }));
  expect(shown.map((ids) => [...ids].sort())).toEqual([[LOOSE, NOTE].sort()]);
});

it("an undo's step skipped for another reason than `changed` is the undo's to say, not this sentence's", async () => {
  renderWithProviders(
    <Probe answers={[[{ id: LOOSE, reason: "gone" }, changed(NOTE)]]} undone={[LOOSE, NOTE]} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(
    await toastOf("Your change to the note was set aside: someone else touched it meanwhile."),
  ).not.toBeNull();
});

it("BRD-29: summed over the answers since my last gesture, a kept batch and the one behind it", async () => {
  renderWithProviders(<Probe answers={[[changed(LOOSE), changed(NOTE)], [changed(ZONE)]]} />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  await userEvent.click(screen.getByRole("button", { name: "answer 1" }));
  expect(
    await toastOf("3 changes set aside on 3 items: someone else touched them meanwhile."),
  ).not.toBeNull();
});

it("BRD-29: the undo's and the removal's toast, the same look", async () => {
  renderWithProviders(<Probe answers={[[changed(LOOSE)]]} />);
  await userEvent.click(screen.getByRole("button", { name: "undo skip" }));
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  const skip = await toastOf("Undo skipped: “A” changed since your gesture.");
  const aside = await toastOf(ONE);
  expect(aside.parentElement).toBe(skip.parentElement);
  expect(aside.getAttribute("data-type")).toBe(skip.getAttribute("data-type"));
});

it("BRD-29: never on a timer, and goes at my next gesture; the next count starts again", async () => {
  const info = spyOn(toast, "info");
  renderWithProviders(<Probe answers={[[changed(LOOSE)], [changed(LOOSE)]]} />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  await toastOf(ONE);
  // `lasting`: no timeout of its own, taken down by its id alone.
  expect(info.mock.calls.at(-1)?.[1]).toMatchObject({ lasting: true });
  info.mockRestore();
  await userEvent.click(screen.getByRole("button", { name: "gesture" }));
  await waitFor(async () => expect(within(await region()).queryByText(ONE)).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "answer 1" }));
  expect(await toastOf(ONE)).not.toBeNull();
});

/** The board's page, keyed by its id: another page unmounts it, the toaster staying. */
function Pages() {
  const [open, setOpen] = useState(true);
  return (
    <>
      {open ? <Probe answers={[[changed(LOOSE)]]} /> : null}
      <button type="button" onClick={() => setOpen(false)}>
        another page
      </button>
    </>
  );
}

it("goes with its page: the board's page left, the sentence is taken down", async () => {
  renderWithProviders(<Pages />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  await toastOf(ONE);
  await userEvent.click(screen.getByRole("button", { name: "another page" }));
  await waitFor(async () => expect(within(await region()).queryByText(ONE)).toBeNull());
});

it("an answer that set nothing aside says nothing", async () => {
  const info = spyOn(toast, "info");
  renderWithProviders(<Probe answers={[[{ id: id(17), reason: "bounds" }]]} />);
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(info).not.toHaveBeenCalled();
  info.mockRestore();
});

it("my delete of a zone or a section set aside blames nobody: it changed since my last read", async () => {
  const S = id(30);
  const Z = id(31);
  renderWithProviders(
    <Probe
      answers={[[changed(S)], [changed(Z)]]}
      deleted={{ [S]: { name: "S", kind: "section" }, [Z]: { name: "", kind: "zone" } }}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "answer 0" }));
  expect(
    await toastOf(
      "Your deletion of “S” was set aside: the section changed since your last read. Delete it again if you want.",
    ),
  ).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "gesture" }));
  await userEvent.click(screen.getByRole("button", { name: "answer 1" }));
  expect(
    await toastOf(
      "Your deletion of the section was set aside: the section changed since your last read. Delete it again if you want.",
    ),
  ).not.toBeNull();
});
