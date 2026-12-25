import { afterEach, expect, it, mock } from "bun:test";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Column, DataTable, useSelection } from "@/components/data-table/data-table";
import { useListPreferences } from "@/stores/list-preferences";
import { expectFocusAfterRemoval } from "../helpers/focus";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

interface Entry {
  id: string;
  title: string;
  kind: string;
  owner: string;
}

const ROWS: Entry[] = [
  { id: "a1", title: "First", kind: "Draft", owner: "Ada" },
  { id: "b2", title: "Second", kind: "Published", owner: "Grace" },
];

const COLUMNS: [Column<Entry>, ...Column<Entry>[]] = [
  { id: "title", header: "Title", cell: (row) => row.title },
  { id: "kind", header: "Kind", cell: (row) => row.kind },
  { id: "owner", header: "Owner", cell: (row) => row.owner },
];

afterEach(() => useListPreferences.getState().reset());

/** The computer's rendering: the phone's cards hold the same values. */
const table = () => within(screen.getByRole("table"));
const headers = () =>
  table()
    .getAllByRole("columnheader")
    .map((head) => head.textContent ?? "");

/** A list with a selection and no region of its own: the table must hold the focus itself. */
function Selectable({ rows = ROWS.slice(0, 1) }: { rows?: Entry[] }) {
  const selection = useSelection(rows.map((row) => row.id));
  return (
    <DataTable
      label="Rows"
      rows={rows}
      rowKey={(row) => row.id}
      rowName={(row) => row.title}
      columns={[{ header: "Title", cell: (row) => row.title }]}
      selection={selection}
    />
  );
}

function Viewed({ columns = COLUMNS }: { columns?: [Column<Entry>, ...Column<Entry>[]] }) {
  return (
    <DataTable
      id="entries"
      label="Rows"
      rows={ROWS}
      rowKey={(row) => row.id}
      rowName={(row) => row.title}
      columns={columns}
    />
  );
}

/** A table that keeps a view loads its engine on first render. */
async function renderViewed(ui: Parameters<typeof renderWithProviders>[0]) {
  renderWithProviders(ui);
  await screen.findByRole("table");
}

const openView = () =>
  userEvent.click(screen.getByRole("button", { name: t("common.table.view") }));

it("keeps the focus in the table when the bulk actions leave with the selection", async () => {
  renderWithProviders(<Selectable />);
  await userEvent.click(
    screen.getAllByRole("checkbox", {
      name: t("common.table.select", { name: "First" }),
    })[0] as HTMLElement,
  );
  await userEvent.click(screen.getByRole("button", { name: t("common.table.clearSelection") }));
  expect(screen.queryByRole("button", { name: t("common.table.clearSelection") })).toBeNull();
  const region = await expectFocusAfterRemoval();
  expect(region.contains(screen.getByRole("table"))).toBe(true);
});

it("turns select all mixed over a part of the rows, and says the count", async () => {
  renderWithProviders(<Selectable rows={ROWS} />);
  await userEvent.click(
    table().getByRole("checkbox", { name: t("common.table.select", { name: "First" }) }),
  );
  expect(
    table()
      .getByRole("checkbox", { name: t("common.table.selectAll") })
      .getAttribute("aria-checked"),
  ).toBe("mixed");
  expect(screen.getAllByText(t("common.table.selected", { count: 1 })).length).toBeGreaterThan(0);
});

it("sorts through the caller, its header's button the other way, its menu toward a direction", async () => {
  const onSort = mock((_to?: "ascending" | "descending") => {});
  await renderViewed(
    <Viewed
      columns={[
        { id: "title", header: "Title", cell: (row) => row.title },
        {
          id: "kind",
          header: "Kind",
          cell: (row) => row.kind,
          sort: { direction: "ascending", onSort },
        },
      ]}
    />,
  );
  const head = table().getByRole("columnheader", { name: /Kind/ });
  expect(head.getAttribute("aria-sort")).toBe("ascending");
  await userEvent.click(within(head).getByRole("button", { name: "Kind" }));
  expect(onSort).toHaveBeenLastCalledWith();
  await userEvent.click(
    within(head).getByRole("button", { name: t("common.table.columnOptions", { name: "Kind" }) }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("common.table.sortDescending") }),
  );
  expect(onSort).toHaveBeenLastCalledWith("descending");
});

it("writes a filter's choice through the caller and removes it from its chip", async () => {
  const onChange = mock((_value: string | undefined) => {});
  await renderViewed(
    <Viewed
      columns={[
        { id: "title", header: "Title", cell: (row) => row.title },
        {
          id: "kind",
          header: "Kind",
          cell: (row) => row.kind,
          filter: {
            options: [
              { value: "draft", label: "Draft" },
              { value: "published", label: "Published" },
            ],
            value: "draft",
            onChange,
          },
        },
      ]}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: t("common.table.chip", { name: "Kind", value: "Draft" }) }),
  );
  await userEvent.click(await screen.findByRole("menuitemradio", { name: "Published" }));
  expect(onChange).toHaveBeenLastCalledWith("published");
  await userEvent.click(
    screen.getByRole("button", {
      name: t("common.table.removeFilter", { name: "Kind", value: "Draft" }),
    }),
  );
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

it("takes a hidden column out of the table, and restores it from the store", async () => {
  useListPreferences.getState().setTable("entries", { hidden: ["owner"], start: [], end: [] });
  await renderViewed(<Viewed />);
  expect(headers().some((head) => head.includes("Owner"))).toBe(false);
  expect(table().queryByText("Ada")).toBeNull();
  await openView();
  await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Owner" }));
  expect(useListPreferences.getState().tables.entries?.hidden).toEqual([]);
  expect(table().queryByText("Ada")).not.toBeNull();
});

it("hides a column from its own menu, and never the row's title", async () => {
  await renderViewed(<Viewed />);
  await userEvent.click(
    screen.getByRole("button", { name: t("common.table.columnOptions", { name: "Kind" }) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: t("common.table.hide") }));
  expect(useListPreferences.getState().tables.entries?.hidden).toEqual(["kind"]);
  expect(headers().some((head) => head.includes("Kind"))).toBe(false);
  await openView();
  expect(screen.queryByRole("menuitemcheckbox", { name: "Title" })).toBeNull();
});

it("keeps a pinned column in the columns' order, so the reading order never follows the pinning", async () => {
  useListPreferences.getState().setTable("entries", { hidden: [], start: ["owner"], end: [] });
  await renderViewed(<Viewed />);
  expect(headers().map((head) => head.replace(/\s+/g, ""))).toEqual(["Title", "Kind", "Owner"]);
  const owner = table().getByRole("columnheader", { name: /Owner/ });
  expect(owner.getAttribute("data-pinned")).toBe("start");
  expect(owner.className).toContain("pinned-cell");
});

it("pins a column from its menu, and writes the side in the store", async () => {
  await renderViewed(<Viewed />);
  await userEvent.click(
    screen.getByRole("button", { name: t("common.table.columnOptions", { name: "Owner" }) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: t("common.table.pinEnd") }));
  expect(useListPreferences.getState().tables.entries?.end).toEqual(["owner"]);
});

it("writes the density and reads it back", async () => {
  await renderViewed(<Viewed />);
  const cell = () => table().getByText("First");
  expect(cell().className).toContain("py-2");
  expect(cell().closest("tr")?.className).toContain("h-(--size-row)");
  await openView();
  await userEvent.click(
    await screen.findByRole("menuitemradio", { name: t("common.table.compact") }),
  );
  expect(useListPreferences.getState().compact).toBe(true);
  expect(cell().className).toContain("py-1");
  expect(cell().closest("tr")?.className).toContain("h-(--size-row-compact)");
});

it("drops a column the store names that the table no longer has", async () => {
  useListPreferences.getState().setTable("entries", { hidden: ["gone"], start: ["gone"], end: [] });
  await renderViewed(<Viewed />);
  expect(headers()).toHaveLength(3);
  await userEvent.click(
    screen.getByRole("button", { name: t("common.table.columnOptions", { name: "Kind" }) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: t("common.table.hide") }));
  expect(useListPreferences.getState().tables.entries).toEqual({
    hidden: ["kind"],
    start: [],
    end: [],
  });
});
