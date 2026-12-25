import { expect, it } from "bun:test";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { fireEvent, screen, within } from "@testing-library/react";
import type { BoardControls } from "@/modules/boards/canvas/board-controls";
import { PropertiesPanel } from "@/modules/boards/components/properties-panel";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot, type ScreenPlace } from "@/modules/boards/engine/page-store";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";

it("BRD-39: with no colour chosen, shows the ink the line is drawn in, and no colour for no fill", () => {
  const engine = {
    page: new MemoryPageStore(emptySnapshot("page")),
    inkOf: () => "rgb(1, 2, 3)",
  } as unknown as BoardControls;
  renderWithProviders(
    <PropertiesPanel boardId={BOARD} engine={engine} selection={[]} tool="rectangle" />,
  );
  // The field's grey, « #8b8d98 », was read as the colour of a line drawn black (16/12/2026).
  expect(screen.queryByPlaceholderText("#8b8d98")).toBeNull();
  const worn = () =>
    screen.getByLabelText(t("common.color.pick")).style.getPropertyValue("--swatch");
  expect(worn()).toBe("rgb(1, 2, 3)");
  // A shape's fill is behind its own tab, over the same chart.
  fireEvent.click(screen.getByRole("button", { name: t("boards.board.style.fill") }));
  expect(worn()).toBe("transparent");
});

it("BRD-39: offers the project's opaque colours by their names, each once, before the chart", async () => {
  const color = (name: string, value: string) => ({
    name,
    kind: "color" as const,
    value,
    themes: {},
  });
  installApi({
    "GET /api/v1/boards/{id}/design-tokens": () => ({
      data: success({
        sha256: null,
        editable: false,
        themes: [],
        tokens: [
          color("--encre", "#10241B"),
          color("--titre", "var(--encre)"),
          color("--voile", "rgb(0 0 0 / 40%)"),
          // One of the chart's too, under the project's name.
          color("--accent", "#5b3df5"),
          { name: "--espace", kind: "spacing" as const, value: "24px", themes: {} },
        ],
      }),
    }),
  });
  const engine = {
    page: new MemoryPageStore(emptySnapshot("page")),
    inkOf: () => "rgb(1, 2, 3)",
  } as unknown as BoardControls;
  renderWithProviders(
    <PropertiesPanel boardId={BOARD} engine={engine} selection={[]} tool="rectangle" />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const own = await screen.findByRole("radiogroup", {
    name: `${t("boards.board.style.colour")}, ${t("common.color.project")}`,
  });
  const names = (group: HTMLElement) =>
    within(group)
      .getAllByRole("radio")
      .map((one) => one.getAttribute("aria-label"));
  expect(names(own)).toEqual(["encre", "accent"]);
  // The chart after them: ten greys, then ten hues at five strengths, each cell under its own name.
  const chart = names(screen.getByRole("radiogroup", { name: t("boards.board.style.colour") }));
  expect(chart).toHaveLength(60);
  expect(new Set(chart).size).toBe(60);
});

it("BRD-39: several screens selected offer how they line up, and no look of a drawing", () => {
  const [one, other] = ["s1", "s2"].map((id) => ({ id }) as ScreenPlace);
  const arranged: unknown[] = [];
  const engine = {
    page: new MemoryPageStore({
      ...emptySnapshot("page"),
      screens: new Map([one, other].flatMap((each) => (each ? [[each.id, each]] : []))),
    }),
    inkOf: () => "rgb(1, 2, 3)",
    arrange: (...call: unknown[]) => arranged.push(call),
  } as unknown as BoardControls;
  renderWithProviders(
    <PropertiesPanel boardId={BOARD} engine={engine} selection={["s1", "s2"]} tool="select" />,
  );
  expect(screen.queryByRole("radiogroup")).toBeNull();
  const button = (how: string) =>
    screen.getByRole("button", { name: t(`boards.board.style.arrange.${how}`) });
  expect(button("spread-x").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button("top"));
  expect(arranged).toEqual([[["s1", "s2"], "top"]]);
});

it("BRD-39: an arrow offers its path and its ends, a shape its words' look only once it has some", () => {
  const at = { parentId: null, color: null, x: 0, y: 0, w: 100, h: 50 };
  const shape = { kind: "shape", shape: "rectangle" } as const;
  const node = (id: string, object: BoardObject) => [id, { ...at, id, name: "", object }] as const;
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 50 },
  ];
  const restyled: unknown[] = [];
  const engine = {
    page: new MemoryPageStore({
      ...emptySnapshot("page"),
      nodes: new Map([
        node("arrow", { kind: "arrow", points, fromId: null, toId: null, route: "curve" }),
        node("worded", { ...shape, text: "Payer" }),
        node("bare", shape),
      ]) as never,
    }),
    inkOf: () => "rgb(1, 2, 3)",
    restyle: (...call: unknown[]) => restyled.push(call),
  } as unknown as BoardControls;
  const panel = (id: string) => (
    <PropertiesPanel boardId={BOARD} engine={engine} selection={[id]} tool="select" />
  );
  const style = (key: string) => t(`boards.board.style.${key}`);
  const row = (key: string) => screen.queryByRole("group", { name: style(key) });
  const choice = (key: string) => screen.getByRole("button", { name: style(key) });

  const { rerender } = renderWithProviders(panel("arrow"));
  expect(choice("routes.curve").getAttribute("aria-pressed")).toBe("true");
  expect(choice("heads.arrow").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(choice("routes.elbow"));
  fireEvent.click(choice("heads.both"));
  fireEvent.click(choice("heads.none"));
  expect(restyled.splice(0)).toEqual([
    [["arrow"], { route: "elbow" }],
    [["arrow"], { head: "arrow", tail: "arrow" }],
    [["arrow"], { head: "none", tail: "none" }],
  ]);
  expect([row("font"), row("align")]).toEqual([null, null]);

  rerender(panel("worded"));
  expect(choice("aligns.center").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(choice("aligns.start"));
  expect(restyled).toEqual([[["worded"], { align: "start" }]]);
  expect([row("font"), row("size"), row("route")].map(Boolean)).toEqual([true, true, false]);

  rerender(panel("bare"));
  expect([row("font"), row("size"), row("align")]).toEqual([null, null, null]);
});
