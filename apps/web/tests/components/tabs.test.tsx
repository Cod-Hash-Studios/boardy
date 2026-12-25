import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function Sections() {
  return (
    <Tabs defaultValue="general">
      <TabsList aria-label="Settings">
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="members">Members</TabsTrigger>
        <TabsTrigger value="billing">Billing</TabsTrigger>
      </TabsList>
      <TabsContent value="general">General panel</TabsContent>
      <TabsContent value="members">Members panel</TabsContent>
      <TabsContent value="billing">Billing panel</TabsContent>
    </Tabs>
  );
}

it("is a tab list whose arrows choose a tab and show its panel, Home and End reaching the ends", async () => {
  render(<Sections />);
  const list = screen.getByRole("tablist", { name: "Settings" });
  expect(list).not.toBeNull();
  const general = screen.getByRole("tab", { name: "General" });
  expect(general.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("General panel");

  await userEvent.tab();
  expect(document.activeElement).toBe(general);
  await userEvent.keyboard("{ArrowRight}");
  const members = screen.getByRole("tab", { name: "Members" });
  expect(document.activeElement).toBe(members);
  expect(members.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").textContent).toBe("Members panel");

  await userEvent.keyboard("{End}");
  expect(screen.getByRole("tab", { name: "Billing" }).getAttribute("aria-selected")).toBe("true");
  await userEvent.keyboard("{Home}");
  expect(general.getAttribute("aria-selected")).toBe("true");
});

it("slides its indicator to the tab chosen by its clip, never its width, on the motion tokens", () => {
  const { container } = render(<Sections />);
  const indicator = container.querySelector("[data-slot=tabs-indicator]");
  const classes = [...(indicator?.classList ?? [])];
  expect(classes).toEqual(
    expect.arrayContaining([
      "tab-indicator",
      "transition-[clip-path]",
      "duration-(--duration-base)",
      "ease-in-out",
    ]),
  );
});
