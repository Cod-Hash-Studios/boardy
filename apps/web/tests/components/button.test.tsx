import { expect, it } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CalendarIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Chromium moves the focus to `<body>` when the focused button turns `disabled`.
 * So `Button` never sets `disabled`: it uses `aria-disabled` and ignores activation.
 */

it("keeps a busy button focusable, announces it busy and unavailable, and ignores a click", async () => {
  let clicks = 0;
  render(
    <Button pending onClick={() => clicks++}>
      Show more
    </Button>,
  );
  const button = screen.getByRole("button", { name: "Show more" });

  await userEvent.click(button);
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  expect(clicks).toBe(0);
  expect(document.activeElement).toBe(button);
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.getAttribute("aria-busy")).toBe("true");
});

/** happy-dom applies no stylesheet, so the dimming is read from the classes. */
const dimming = (button: HTMLElement) =>
  button.className.split(/\s+/).filter((name) => /(?:^|:)opacity-/.test(name));

it("draws a busy button at full strength, its label legible: only an unavailable one is dimmed", () => {
  render(
    <>
      <Button pending>Save</Button>
      <Button disabled>Next</Button>
    </>,
  );
  const busy = screen.getByRole("button", { name: "Save" });
  const unavailable = screen.getByRole("button", { name: "Next" });

  // A busy button's dimming classes are all gated by `not-aria-busy:`.
  expect(dimming(busy).filter((name) => !name.includes("not-aria-busy:"))).toEqual([]);
  expect(busy.getAttribute("aria-busy")).toBe("true");
  expect(dimming(unavailable).length).toBeGreaterThan(0);
  expect(unavailable.hasAttribute("aria-busy")).toBe(false);
});

it("keeps an unavailable button focusable and ignores a click and a key", async () => {
  let clicks = 0;
  render(
    <Button disabled onClick={() => clicks++}>
      Next
    </Button>,
  );
  const button = screen.getByRole("button", { name: "Next" });

  await userEvent.click(button);
  button.focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard(" ");
  expect(clicks).toBe(0);
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.hasAttribute("aria-busy")).toBe(false);
});

it("submits no form while its submit button is busy, by click or by Enter in a field", async () => {
  let submits = 0;
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submits++;
      }}
    >
      <input aria-label="Email" />
      <Button type="submit" pending>
        Send
      </Button>
    </form>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await userEvent.type(screen.getByLabelText("Email"), "a@example.com{Enter}");
  expect(submits).toBe(0);
});

function Busy({ onClick }: { onClick: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      pending={pending}
      onClick={() => {
        onClick();
        setPending(true);
        setTimeout(() => setPending(false), 0);
      }}
    >
      Retry
    </Button>
  );
}

it("acts again once it is no longer busy, with the focus where it was", async () => {
  let clicks = 0;
  render(<Busy onClick={() => clicks++} />);
  const button = screen.getByRole("button", { name: "Retry" });

  await userEvent.click(button);
  await screen.findByRole("button", { name: "Retry", busy: false });
  await userEvent.keyboard("{Enter}");
  expect(clicks).toBe(2);
  expect(document.activeElement).toBe(button);
});

it("draws a busy button's spinner, hidden from a screen reader, which hears aria-busy", async () => {
  render(<Button pending>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });
  const spinner = await waitFor(() => {
    const found = button.querySelector("[data-slot=spinner]");
    if (!found) throw new Error("no spinner yet");
    return found;
  });
  expect(spinner.getAttribute("aria-hidden")).toBe("true");
  expect(
    render(<Button>Save again</Button>).container.querySelector("[data-slot=spinner]"),
  ).toBeNull();
});

it("shows no spinner for a short wait, and keeps one shown long enough not to blink", async () => {
  // The owner, 2026-11-27: the spinner after SPINNER_DELAY_MS, kept SPINNER_MIN_MS once shown.
  const { rerender } = render(<Button pending>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });
  const spinner = () => button.querySelector("[data-slot=spinner]");
  expect(spinner()).toBeNull();
  await waitFor(() => expect(spinner()).not.toBeNull());
  rerender(<Button>Save</Button>);
  // Done at once: the button is available again, its spinner still drawn.
  expect(button.hasAttribute("aria-busy")).toBe(false);
  expect(spinner()).not.toBeNull();
  await waitFor(() => expect(spinner()).toBeNull());
});

it("replaces an icon button's icon with its spinner while busy, keeping its name", async () => {
  // Beside the icon, the spinner overflowed a 24–40px square and was clipped.
  render(
    <>
      <Button size="icon" aria-label="Choose a date" pending>
        <CalendarIcon />
      </Button>
      <Button size="icon-sm" pending>
        <PlusIcon />
        <span className="sr-only">Add</span>
      </Button>
    </>,
  );
  for (const name of ["Choose a date", "Add"]) {
    const button = screen.getByRole("button", { name });
    expect(button.getAttribute("aria-busy")).toBe("true");
    const drawn = () =>
      [...button.querySelectorAll("svg")]
        .filter((svg) => !svg.closest(".sr-only"))
        .map((svg) => svg.getAttribute("data-slot"));
    await waitFor(() => expect(drawn()).toEqual(["spinner"]));
  }
});
