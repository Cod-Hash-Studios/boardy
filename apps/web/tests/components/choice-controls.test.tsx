import { describe, expect, it } from "bun:test";
import { read } from "@app/testing/files";
import { stylesheet } from "@app/tooling/colour";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { renderWithProviders } from "../helpers/render";

/**
 * Unavailable controls use `aria-disabled`, never the native `disabled`.
 * Native `disabled` throws the focus to `<body>`.
 */

describe("a choice control", () => {
  for (const [name, role, control] of [
    ["checkbox", "checkbox", <Checkbox key="c" aria-label="Notify" disabled />],
    ["switch", "switch", <Switch key="s" aria-label="Notify" disabled />],
  ] as const) {
    it(`${name}: unavailable, stays focusable and unchanged by a click or Space`, async () => {
      render(control);
      const box = screen.getByRole(role, { name: "Notify" });
      await userEvent.click(box);
      box.focus();
      await userEvent.keyboard(" ");
      expect(document.activeElement).toBe(box);
      expect(box.getAttribute("aria-checked")).toBe("false");
      expect(box.hasAttribute("disabled")).toBe(false);
      expect(box.getAttribute("aria-disabled")).toBe("true");
    });

    it(`${name}: available, a click changes it`, async () => {
      render(
        name === "checkbox" ? <Checkbox aria-label="Notify" /> : <Switch aria-label="Notify" />,
      );
      const box = screen.getByRole(role, { name: "Notify" });
      await userEvent.click(box);
      expect(box.getAttribute("aria-checked")).toBe("true");
    });
  }

  it("checkbox: mixed is filled as checked is, its dash the only difference", async () => {
    // `data-checked:` matches only `data-state="checked"`, which would leave a mixed box empty.
    render(
      <>
        <Checkbox aria-label="All" checked="indeterminate" />
        <Checkbox aria-label="One" checked />
      </>,
    );
    const mixed = screen.getByRole("checkbox", { name: "All" });
    const checked = screen.getByRole("checkbox", { name: "One" });
    expect(mixed.getAttribute("aria-checked")).toBe("mixed");
    expect(mixed.className).toBe(checked.className);
    // The `filled` variant selects both states.
    const filled: string[] = [];
    stylesheet(await read("apps/web/src/app/globals.css")).walkAtRules("custom-variant", (rule) => {
      if (rule.params === "data-filled")
        rule.walkRules((nested) => {
          filled.push(nested.selector.replaceAll("&", "*"));
        });
    });
    expect(filled).toHaveLength(1);
    expect([mixed, checked].map((box) => box.matches(filled[0] ?? "none"))).toEqual([true, true]);
    // The control: equal empty boxes would pass the rest.
    expect(/(?:^|\s)data-filled:bg-\S+/.test(mixed.className)).toBe(true);
  });

  it("radio group: an unavailable option stays focusable and is never chosen", async () => {
    render(
      <RadioGroup aria-label="Plan" defaultValue="free">
        <RadioGroupItem value="free" aria-label="Free" />
        <RadioGroupItem value="team" aria-label="Team" disabled />
      </RadioGroup>,
    );
    const team = screen.getByRole("radio", { name: "Team" });
    await userEvent.click(team);
    expect(team.getAttribute("aria-checked")).toBe("false");
    expect(team.hasAttribute("disabled")).toBe(false);
    expect(team.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("radio", { name: "Free" }).getAttribute("aria-checked")).toBe("true");
  });

  it("toggle: unavailable, stays focusable and unpressed by a click or Space", async () => {
    render(<Toggle aria-label="Bold" disabled />);
    const toggle = screen.getByRole("button", { name: "Bold" });
    await userEvent.click(toggle);
    toggle.focus();
    await userEvent.keyboard(" ");
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(toggle.hasAttribute("disabled")).toBe(false);
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
  });

  it("toggle: available, a click presses it", async () => {
    render(<Toggle aria-label="Bold" />);
    const toggle = screen.getByRole("button", { name: "Bold" });
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("toggle group: an unavailable option stays focusable and is never chosen", async () => {
    render(
      <ToggleGroup type="single" aria-label="View" defaultValue="list">
        <ToggleGroupItem value="list" aria-label="List" />
        <ToggleGroupItem value="grid" aria-label="Grid" disabled />
      </ToggleGroup>,
    );
    const grid = screen.getByRole("button", { name: "Grid" });
    await userEvent.click(grid);
    act(() => grid.focus());
    await userEvent.keyboard(" ");
    expect(document.activeElement).toBe(grid);
    expect(grid.getAttribute("aria-pressed")).toBe("false");
    expect(grid.hasAttribute("disabled")).toBe(false);
    expect(grid.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a group cannot be made unavailable by a native disabled", () => {
    // Radix turns a group's `disabled` into native `disabled` on every option.
    render(
      <>
        <ToggleGroup
          type="single"
          aria-label="View"
          // @ts-expect-error only its toggles can be unavailable, one by one
          disabled
        >
          <ToggleGroupItem value="list" aria-label="List" />
        </ToggleGroup>
        <RadioGroup
          aria-label="Plan"
          // @ts-expect-error only its options can be unavailable, one by one
          disabled
        >
          <RadioGroupItem value="free" aria-label="Free" />
        </RadioGroup>
      </>,
    );
    const options = [
      screen.getByRole("button", { name: "List" }),
      screen.getByRole("radio", { name: "Free" }),
    ];
    expect(options.map((option) => option.hasAttribute("disabled"))).toEqual([false, false]);
  });

  it("toggle group: an available option is chosen by a click", async () => {
    render(
      <ToggleGroup type="single" aria-label="View" defaultValue="list">
        <ToggleGroupItem value="list" aria-label="List" />
        <ToggleGroupItem value="grid" aria-label="Grid" />
      </ToggleGroup>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Grid" }));
    expect(screen.getByRole("button", { name: "Grid" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("false");
  });
});

it("a button presses, a switch's thumb moves and a check grows in, on the motion tokens", () => {
  // Guards against a shadcn `add` putting back the vendor's motion.
  const { container } = render(
    <>
      <Button>Save</Button>
      <Button variant="link">Read</Button>
      <Switch aria-label="Notify" defaultChecked />
      <Checkbox aria-label="Agree" defaultChecked />
    </>,
  );
  const classes = (element: Element | null) => [...(element?.classList ?? [])];
  const press = "active:not-aria-[haspopup]:not-aria-disabled:scale-press";
  expect(classes(screen.getByRole("button", { name: "Save" }))).toContain(press);
  expect(classes(screen.getByRole("button", { name: "Read" }))).not.toContain(press);
  expect(classes(container.querySelector("[data-slot=switch-thumb]"))).toEqual(
    expect.arrayContaining(["transition-transform", "ease-in-out"]),
  );
  expect(classes(container.querySelector("[data-slot=checkbox-indicator]"))).toEqual(
    expect.arrayContaining(["animate-in", "fade-in-0", "zoom-in-75", "duration-(--duration-fast)"]),
  );
});

it("a tooltip names what it describes, shown under the pointer", async () => {
  // happy-dom matches no `:focus-visible`, which Base UI asks before it opens
  // a tooltip on focus: the kit page's end-to-end spec holds the focus.
  render(
    <TooltipProvider delay={0}>
      <Tooltip>
        <TooltipTrigger>Export</TooltipTrigger>
        <TooltipContent>Downloads the list as CSV</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  );
  await userEvent.hover(screen.getByRole("button", { name: "Export" }));
  const popup = await screen.findByText("Downloads the list as CSV");
  expect(popup.closest("[data-slot=tooltip-content]")).not.toBeNull();
});

it("every control unavailableProps keeps unavailable looks it", () => {
  // Styled on `disabled:` alone, an `aria-disabled` control would look available.
  renderWithProviders(
    <>
      <Button disabled>Save</Button>
      <Checkbox aria-label="Agree" disabled />
      <Switch aria-label="Notify" disabled />
      <RadioGroup aria-label="Plan">
        <RadioGroupItem value="team" aria-label="Team" disabled />
      </RadioGroup>
      <Toggle aria-label="Bold" disabled />
      <ToggleGroup type="multiple" aria-label="Style">
        <ToggleGroupItem value="italic" aria-label="Italic" disabled />
      </ToggleGroup>
    </>,
  );
  const unavailable = [...document.querySelectorAll('[aria-disabled="true"]')];
  expect(unavailable).toHaveLength(6);
  const dimmed = /^aria-disabled:(?:not-aria-busy:)?opacity-50$/;
  expect(
    unavailable
      .filter((element) => ![...element.classList].some((name) => dimmed.test(name)))
      .map((element) => element.getAttribute("role") ?? element.tagName),
  ).toEqual([]);
});
