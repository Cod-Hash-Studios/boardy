import { expect, it } from "bun:test";
import { zodResolver } from "@hookform/resolvers/zod";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { z } from "zod";
import { Form, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

const schema = z.object({
  first: z.string().min(2, "First is too short."),
  second: z.string().min(2, "Second is too short."),
  third: z.string().min(2, "Third is too short."),
});
type Values = z.infer<typeof schema>;

let submitted: Values[] = [];

function Fields({ fields = ["first", "second", "third"] as const, requireChange = false } = {}) {
  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { first: "ok", second: "ok", third: "ok" },
  });
  return (
    <Form
      form={form}
      requireChange={requireChange}
      onSubmit={async (values) => {
        submitted.push(values);
      }}
    >
      {fields.map((name) => (
        <FormField key={name} control={form.control} name={name} label={name}>
          {(field, props) => <Input {...field} {...props} />}
        </FormField>
      ))}
      <Button type="submit">Save</Button>
    </Form>
  );
}

function reset() {
  submitted = [];
}

it("says nothing before the first submit, even once a field is left", async () => {
  reset();
  renderWithProviders(<Fields />);
  await userEvent.clear(screen.getByLabelText("first"));
  await userEvent.tab();
  expect(screen.queryByText("First is too short.")).toBeNull();
});

it("on a refused submit, focuses the first field in error", async () => {
  reset();
  renderWithProviders(<Fields />);
  await userEvent.clear(screen.getByLabelText("second"));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Second is too short.")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText("second"));
  expect(submitted).toHaveLength(0);
});

/** A control that spreads only `FormField`'s props, as a select does. */
function Choice() {
  const form = useAppForm<{ plan: string }>({
    resolver: zodResolver(z.object({ plan: z.string().min(1, "Choose a plan.") })),
    defaultValues: { plan: "" },
  });
  return (
    <Form form={form} onSubmit={() => {}}>
      <FormField control={form.control} name="plan" label="Plan">
        {(field, props) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger {...props}>
              <SelectValue>{field.value}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="free">Free</SelectItem>
              <SelectItem value="team">Team</SelectItem>
            </SelectContent>
          </Select>
        )}
      </FormField>
      <Button type="submit">Save</Button>
    </Form>
  );
}

it("says a refusal in its status region when the focus was already on the field", async () => {
  reset();
  renderWithProviders(<Fields />);
  const second = screen.getByLabelText("second");
  await userEvent.clear(second);
  await userEvent.type(second, "{Enter}");

  expect(
    await screen.findByText("Second is too short.", { selector: "[role=status]" }),
  ).toBeTruthy();
  expect(document.activeElement).toBe(second);

  await userEvent.type(second, "o");
  expect(screen.getByRole("status").textContent).toBe("");
});

it("leaves its status region empty when the refusal moved the focus, which reads the error", async () => {
  reset();
  renderWithProviders(<Fields />);
  await userEvent.clear(screen.getByLabelText("second"));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("second")));
  expect(screen.getByRole("status").textContent).toBe("");
});

function Refused({ answered }: { answered: Promise<void> }) {
  const form = useAppForm<{ name: string }>({ defaultValues: { name: "taken" } });
  return (
    <Form
      form={form}
      onSubmit={async () => {
        await answered;
        form.setError("name", { message: "Taken." }, { shouldFocus: true });
      }}
    >
      <FormField control={form.control} name="name" label="name">
        {(field, props) => <Input {...field} {...props} />}
      </FormField>
      <Button type="submit">Save</Button>
    </Form>
  );
}

it("leaves its status region empty when a server refusal brings the focus back to the field", async () => {
  let refuse: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  renderWithProviders(<Refused answered={answered} />);
  const name = screen.getByLabelText("name");
  await userEvent.type(name, "{Enter}");
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));

  await act(async () => refuse());

  // The focused field reads its error, so the status must not say it twice.
  await waitFor(() => expect(document.activeElement).toBe(name));
  expect(await screen.findByText("Taken.")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("");
});

it("on a refused submit, focuses a select, which takes the field's ref through its props", async () => {
  renderWithProviders(<Choice />);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Choose a plan.")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Plan" }));
});

/** Holds each async check, so an earlier value's answer can land after a later refusal. */
const held: { value: string; answer: () => void }[] = [];
let holding = false;
const asyncSchema = z.object({
  name: z.string().superRefine(async (value, context) => {
    if (holding) await new Promise<void>((answer) => held.push({ value, answer }));
    if (value.length < 2) context.addIssue({ code: "custom", message: "Name is too short." });
  }),
});

function AsyncField() {
  const form = useAppForm<z.infer<typeof asyncSchema>>({
    resolver: zodResolver(asyncSchema),
    defaultValues: { name: "x" },
  });
  return (
    <Form form={form} onSubmit={async () => {}}>
      <FormField control={form.control} name="name" label="name">
        {(field, props) => <Input {...field} {...props} />}
      </FormField>
      <Button type="submit">Save</Button>
    </Form>
  );
}

it("keeps an error a late answer about an older value would clear", async () => {
  held.length = 0;
  holding = false;
  renderWithProviders(<AsyncField />);
  const name = screen.getByLabelText("name");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Name is too short.");
  holding = true;
  await userEvent.click(name);
  await userEvent.keyboard("{End}y{Backspace}");
  await userEvent.tab();
  await waitFor(() => expect(held.some(({ value }) => value === "xy")).toBe(true));
  for (const check of held.filter(({ value }) => value !== "xy")) check.answer();
  await screen.findByText("Name is too short.");
  await act(async () => held.find(({ value }) => value === "xy")?.answer());
  expect(name).toHaveProperty("value", "x");
  expect(screen.queryByText("Name is too short.")).not.toBeNull();
  holding = false;
});

it("after a refused submit, an error goes as soon as the value is corrected, and none comes while typing", async () => {
  reset();
  renderWithProviders(<Fields />);
  const first = screen.getByLabelText("first");
  await userEvent.clear(first);
  await userEvent.type(first, "x");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("First is too short.");
  expect(first).toHaveProperty("value", "x");
  await userEvent.click(first);
  await userEvent.keyboard("{End}");
  expect(screen.queryByText("First is too short.")).not.toBeNull();
  await userEvent.type(first, "y");
  await waitFor(() => expect(screen.queryByText("First is too short.")).toBeNull());
  expect(first).toHaveProperty("value", "xy");
  await userEvent.type(first, "{Backspace}");
  expect(screen.queryByText("First is too short.")).toBeNull();
  await userEvent.tab();
  await screen.findByText("First is too short.");
});

it("sums up three errors or more at the top, each a link to its field", async () => {
  reset();
  renderWithProviders(<Fields />);
  for (const name of ["first", "second", "third"])
    await userEvent.clear(screen.getByLabelText(name));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  const summary = await screen.findByRole("alert");
  expect(summary.textContent).toContain(t("common.form.summary", { count: 3 }));
  const link = within(summary).getByRole("link", { name: "Third is too short." });
  await userEvent.click(link);
  expect(document.activeElement).toBe(screen.getByLabelText("third"));
});

function Nested() {
  const form = useAppForm<{ address: { street: string; city: string; zip: string } }>({
    resolver: zodResolver(
      z.object({
        address: z.object({
          street: z.string().min(2, "Street is too short."),
          city: z.string().min(2, "City is too short."),
          zip: z.string().min(2, "Zip is too short."),
        }),
      }),
    ),
    defaultValues: { address: { street: "", city: "", zip: "" } },
  });
  return (
    <Form form={form} onSubmit={() => {}}>
      {(["address.street", "address.city", "address.zip"] as const).map((name) => (
        <FormField key={name} control={form.control} name={name} label={name}>
          {(field, props) => <Input {...field} {...props} />}
        </FormField>
      ))}
      <Button type="submit">Save</Button>
    </Form>
  );
}

it("sums up nested fields in error, each found by its path", async () => {
  renderWithProviders(<Nested />);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  const summary = await screen.findByRole("alert");
  expect(
    within(summary)
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual(["Street is too short.", "City is too short.", "Zip is too short."]);
});

it("sums up nothing for two errors, which their fields say", async () => {
  reset();
  renderWithProviders(<Fields />);
  for (const name of ["first", "second"]) await userEvent.clear(screen.getByLabelText(name));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Second is too short.");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps submit enabled on an unchanged form, and says there is nothing to save", async () => {
  reset();
  renderWithProviders(<Fields requireChange />);
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.getAttribute("aria-disabled")).toBeNull();
  await userEvent.click(save);
  expect((await screen.findByRole("alert")).textContent).toContain(t("common.form.unchanged"));
  expect(submitted).toHaveLength(0);

  await userEvent.type(screen.getByLabelText("first"), "!");
  await userEvent.click(save);
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(screen.queryByText(t("common.form.unchanged"))).toBeNull();
});
