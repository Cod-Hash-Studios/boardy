import { expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { CodeSlots } from "@/components/ui/code-slots";
import { renderWithProviders } from "../helpers/render";

function Code({
  onWhole = () => {},
  invalid = false,
}: {
  onWhole?: (code: string) => void;
  invalid?: boolean;
}) {
  const [value, setValue] = useState("");
  return (
    <>
      <label htmlFor="code">Code</label>
      <CodeSlots
        id="code"
        length={6}
        value={value}
        aria-invalid={invalid}
        onChange={(code) => {
          setValue(code);
          if (code.length === 6) onWhole(code);
        }}
      />
    </>
  );
}

const slots = () => [...document.querySelectorAll<HTMLElement>("[data-slot=code-slots] > span")];

it("draws six slots over one field, which its label names and a screen reader alone reads", () => {
  renderWithProviders(<Code />);
  const field = screen.getByLabelText("Code");
  expect(field.getAttribute("autocomplete")).toBe("one-time-code");
  expect(field.getAttribute("inputmode")).toBe("numeric");
  expect(field.hasAttribute("maxlength")).toBe(false);
  expect(slots()).toHaveLength(6);
  expect(slots().every((slot) => slot.getAttribute("aria-hidden") === "true")).toBe(true);
});

it("puts each digit typed in its slot and marks the slot that takes the next one", async () => {
  renderWithProviders(<Code />);
  await userEvent.type(screen.getByLabelText("Code"), "4a8 2");
  expect(slots().map((slot) => slot.textContent)).toEqual(["4", "8", "2", "", "", ""]);
  expect(slots().map((slot) => slot.dataset.active === "true")).toEqual([
    false,
    false,
    false,
    true,
    false,
    false,
  ]);
});

it("takes a whole code pasted with its spaces, cut to its length", () => {
  const whole: string[] = [];
  renderWithProviders(<Code onWhole={(code) => whole.push(code)} />);
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "482 913 7" } });
  expect(whole).toEqual(["482913"]);
  expect(
    slots()
      .map((slot) => slot.textContent)
      .join(""),
  ).toBe("482913");
});

it("marks every slot refused with its field", () => {
  renderWithProviders(<Code invalid />);
  expect(slots().every((slot) => slot.dataset.invalid === "true")).toBe(true);
});
