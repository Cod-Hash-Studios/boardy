import { expect, it } from "bun:test";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRemovalToast } from "@/modules/boards/components/use-removal-toast";
import { useUndoToast } from "@/modules/boards/components/use-undo-toast";
import type { Said } from "@/modules/boards/engine/history";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/**
 * BRD-23, BRD-28: an undo that left something as it is says what and why, in the same toast as the
 * removal's, never a stack of messages and never “someone else”, which the tab may not know.
 */
function Probe({ said }: { said: Said }) {
  const say = useUndoToast();
  const removal = useRemovalToast({ undo: () => Promise.resolve() });
  return (
    <>
      <button type="button" onClick={() => say(said)}>
        say
      </button>
      <button type="button" onClick={() => removal.removed(1, "e1")}>
        removed
      </button>
    </>
  );
}

async function toastOf(text: string) {
  const region = await screen.findByRole("region", { name: t("common.ui.notifications") });
  return (await within(region).findByText(text)).closest("[data-slot=toast]") as HTMLElement;
}

const screenNamed = { name: "Accueil 1", kind: "screen" } as const;

const cases: [string, Said, string][] = [
  [
    "one object changed, by its name",
    { kind: "skipped", skips: [{ label: screenNamed, gone: false }] },
    "Undo skipped: “Accueil 1” changed since your gesture.",
  ],
  [
    "one object deleted, by its name",
    { kind: "skipped", skips: [{ label: screenNamed, gone: true }] },
    "Undo skipped: “Accueil 1” was deleted since.",
  ],
  [
    "one object with no name, by its kind",
    { kind: "skipped", skips: [{ label: { name: "", kind: "zone" }, gone: true }] },
    "Undo skipped: a section was deleted since.",
  ],
  [
    "a screen with no name, changed",
    { kind: "skipped", skips: [{ label: { name: "", kind: "screen" }, gone: false }] },
    "Undo skipped: a screen changed since your gesture.",
  ],
  [
    "several at once: one sentence, the count",
    {
      kind: "skipped",
      skips: [
        { label: screenNamed, gone: false },
        { label: { name: "", kind: "note" }, gone: true },
        { label: { name: "Parcours", kind: "zone" }, gone: false },
      ],
    },
    "3 undos skipped: these items changed since your gesture.",
  ],
  ["an image past its day", { kind: "imageGone" }, "This image may not come back."],
];

for (const [name, said, text] of cases)
  it(`says ${name}: “${text}”`, async () => {
    renderWithProviders(<Probe said={said} />);
    await userEvent.click(screen.getByRole("button", { name: "say" }));
    expect(await toastOf(text)).not.toBeNull();
  });

it("is the removal's toast, in the same place, with the same look", async () => {
  renderWithProviders(
    <Probe said={{ kind: "skipped", skips: [{ label: screenNamed, gone: false }] }} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "removed" }));
  await userEvent.click(screen.getByRole("button", { name: "say" }));
  const removal = await toastOf("Image deleted");
  const skip = await toastOf("Undo skipped: “Accueil 1” changed since your gesture.");
  expect(skip.parentElement).toBe(removal.parentElement);
  expect(skip.getAttribute("data-type")).toBe(removal.getAttribute("data-type"));
});
