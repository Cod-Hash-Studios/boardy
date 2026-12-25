import { expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Inbox } from "lucide-react";
import { NothingToShow } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { renderWithProviders } from "../helpers/render";

it("says what will appear, with its one action, its icon hidden from a screen reader", async () => {
  let started = 0;
  const { container } = renderWithProviders(
    <NothingToShow
      icon={Inbox}
      title="No invoices yet"
      description="An invoice shows here once it is sent."
      action={<Button onClick={() => started++}>Create an invoice</Button>}
    />,
  );

  expect(screen.getByText("No invoices yet").dataset.slot).toBe("empty-title");
  expect(screen.getByText("An invoice shows here once it is sent.").dataset.slot).toBe(
    "empty-description",
  );
  const pill = container.querySelector("[data-slot=empty-icon]");
  expect(pill?.className.includes("rounded-surface")).toBe(true);
  expect(pill?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  await userEvent.click(screen.getByRole("button", { name: "Create an invoice" }));
  expect(started).toBe(1);
});

it("draws no action where the screen has none", () => {
  const { container } = renderWithProviders(
    <NothingToShow icon={Inbox} title="Nothing new" description="It shows here." />,
  );
  expect(container.querySelector("[data-slot=empty-content]")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
