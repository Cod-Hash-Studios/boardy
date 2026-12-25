import { expect, it } from "bun:test";
import { zodResolver } from "@hookform/resolvers/zod";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { FormField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

type Values = { name: string };
let setError: ((message?: string) => void) | null = null;

function NameForm() {
  const form = useForm<Values>({ defaultValues: { name: "" } });
  setError = (message) => form.setError("name", message ? { message } : { type: "manual" });
  return (
    <FormField control={form.control} name="name" label="Name" description="As people see it.">
      {(field, props) => <Input {...field} {...props} />}
    </FormField>
  );
}

function described(control: HTMLElement): (string | null | undefined)[] {
  return (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent);
}

it("describes the control by its description, then by its error once there is one", () => {
  render(<NameForm />);
  const control = screen.getByLabelText("Name");
  expect(control.getAttribute("aria-invalid")).toBe("false");
  expect(described(control)).toStrictEqual(["As people see it."]);

  act(() => setError?.("Too short."));
  expect(control.getAttribute("aria-invalid")).toBe("true");
  expect(described(control)).toStrictEqual(["As people see it.", "Too short."]);
});

const pairSchema = z.object({
  first: z.string().min(1, "First is required."),
  second: z.string().min(1, "Second is required."),
});

function PairForm() {
  const form = useForm<z.infer<typeof pairSchema>>({
    resolver: zodResolver(pairSchema),
    defaultValues: { first: "", second: "" },
  });
  return (
    <form onSubmit={form.handleSubmit(() => {})}>
      <FormField control={form.control} name="first" label="First">
        {(field, props) => <Input {...field} {...props} />}
      </FormField>
      <FormField control={form.control} name="second" label="Second">
        {(field, props) => <Input {...field} {...props} />}
      </FormField>
      <button type="submit">Send</button>
    </form>
  );
}

it("announces a refused submit through the focused field, not with an alert per field", async () => {
  render(<PairForm />);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));

  // An alert per field would read every error at once, over the focused field's own.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("First")));
  expect(described(screen.getByLabelText("First"))).toStrictEqual(["First is required."]);
  expect(screen.queryAllByRole("alert").map((alert) => alert.textContent)).toStrictEqual([]);
  expect(screen.queryAllByRole("group").map((group) => group.outerHTML)).toStrictEqual([]);
});

it("names no element that is not there when an error has no message", () => {
  render(<NameForm />);
  const control = screen.getByLabelText("Name");

  act(() => setError?.());
  expect(control.getAttribute("aria-invalid")).toBe("true");
  expect(described(control)).toStrictEqual(["As people see it."]);
});

function AgreeForm() {
  const form = useForm<{ agree: boolean }>({ defaultValues: { agree: false } });
  return (
    <FormField
      control={form.control}
      name="agree"
      label="Agree"
      description="Checked, it is kept."
      orientation="horizontal"
    >
      {(field, props) => (
        <Checkbox {...props} checked={field.value} onCheckedChange={field.onChange} />
      )}
    </FormField>
  );
}

/** The test applies no stylesheet, so the width is read from the classes. */
const classesOf = (element: Element | null) => (element?.getAttribute("class") ?? "").split(/\s+/);

it("lays a checkbox at its own width, its label beside it, in a horizontal field", () => {
  render(<AgreeForm />);
  const checkbox = screen.getByRole("checkbox", { name: "Agree" });
  expect(described(checkbox)).toStrictEqual(["Checked, it is kept."]);
  const field = checkbox.closest("[data-slot=field]");
  expect(field?.getAttribute("data-orientation")).toBe("horizontal");
  // A vertical field widens every child (`*:w-full`), which would stretch a checkbox.
  expect(classesOf(field).filter((name) => /^\*:(?:.*:)?w-full$/.test(name))).toStrictEqual([]);
  expect(
    classesOf(checkbox).filter((name) => /(?:^|:)(?:w-full|flex-1|grow)$/.test(name)),
  ).toStrictEqual([]);
  const label = screen.getByText("Agree");
  expect(checkbox.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});
