import { expect, it } from "bun:test";
import { useRead } from "@app/data/hooks/read";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Rows3 } from "lucide-react";
import { QueryState } from "@/components/query-state";
import { expectFocusAfterRemoval } from "../helpers/focus";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

function Rows({ answer }: { answer: () => Promise<string[]> }) {
  const query = useRead({ queryKey: ["rows"], queryFn: answer, retry: false });
  return (
    <QueryState
      query={query}
      skeleton="h-10 w-full"
      error="The rows could not be loaded."
      empty={{
        when: (rows) => rows.length === 0,
        icon: Rows3,
        title: "No rows yet",
        description: "The rows you add will appear here.",
        action: <button type="button">Add a row</button>,
      }}
    >
      {(rows) => (
        <ul>
          {rows.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      )}
    </QueryState>
  );
}

it("says it is loading, in words a screen reader reads", async () => {
  renderWithProviders(<Rows answer={() => new Promise(() => {})} />);
  const status = await screen.findByRole("status");
  expect(status.textContent).toBe(t("common.loading"));
});

it("says a failed read as an alert, and Retry reads again and shows the rows", async () => {
  let calls = 0;
  renderWithProviders(
    <Rows
      answer={async () => {
        calls++;
        if (calls === 1) throw new Error("API unavailable");
        return ["First row"];
      }}
    />,
  );

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The rows could not be loaded.");
  await userEvent.click(within(alert).getByRole("button", { name: t("common.retry") }));

  expect(await screen.findByText("First row")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  // The Retry button leaves with the alert, so the focus must not fall to <body>.
  await expectFocusAfterRemoval();
});

it("says there is nothing yet rather than showing an empty list: an icon, a title, a sentence, its action", async () => {
  renderWithProviders(<Rows answer={async () => []} />);
  const title = await screen.findByText("No rows yet");
  await waitFor(() => expect(screen.queryByRole("list")).toBeNull());
  const empty = title.closest<HTMLElement>("[data-slot=empty]");
  if (!empty) throw new Error("not drawn by the kit's Empty");
  expect(empty.querySelector("[data-slot=empty-icon] svg")?.getAttribute("aria-hidden")).toBe(
    "true",
  );
  expect(within(empty).queryByText("The rows you add will appear here.")).not.toBeNull();
  expect(within(empty).queryByRole("button", { name: "Add a row" })).not.toBeNull();
});
