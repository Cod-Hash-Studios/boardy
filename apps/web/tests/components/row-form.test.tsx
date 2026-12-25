import { expect, it } from "bun:test";
import { zodResolver } from "@hookform/resolvers/zod";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { z } from "zod";
import { Form } from "@/components/form";
import { useRowForm } from "@/components/row-form";
import { Input } from "@/components/ui/input";
import { renderWithProviders } from "../helpers/render";

const schema = z.object({ name: z.string() });

/** Builds the row anew on every render, as a caller may. */
function NameForm({
  name,
  city,
  submit = () => {},
}: {
  name: string;
  city: string;
  submit?: () => unknown;
}) {
  const { form } = useRowForm({
    row: { name, city },
    values: (row) => ({ name: row.name, city: row.city }),
    resolver: zodResolver(schema.extend({ city: z.string() })),
  });
  return (
    <Form form={form} onSubmit={submit} guard={false}>
      <Input aria-label="Name" {...form.register("name")} />
      <Input aria-label="City" {...form.register("city")} />
      <button type="submit">Save</button>
    </Form>
  );
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

it("follows a row without a revision while clean, and keeps a field being edited", async () => {
  const { rerender } = renderWithProviders(<NameForm name="Ada" city="Paris" />);
  rerender(<NameForm name="Ada L." city="Paris" />);
  await waitFor(() => expect(field("Name").value).toBe("Ada L."));

  await userEvent.type(field("Name"), "!");
  // The same row built anew must not loop the render.
  rerender(<NameForm name="Ada L." city="Paris" />);
  rerender(<NameForm name="Grace" city="Lyon" />);
  await waitFor(() => expect(field("City").value).toBe("Lyon"));
  expect(field("Name").value).toBe("Ada L.!");
});

it("handles a row that arrived during a submit once the submit ends without a save", async () => {
  // A row read during a pending save is held, and must still reach the fields once the save fails.
  let fail: () => void = () => {};
  const submit = () =>
    new Promise<void>((resolve) => {
      fail = resolve;
    });
  const { rerender } = renderWithProviders(<NameForm name="Ada" city="Paris" submit={submit} />);
  await userEvent.type(field("Name"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  rerender(<NameForm name="Ada" city="Lyon" submit={submit} />);
  expect(field("City").value).toBe("Paris");

  fail();
  await waitFor(() => expect(field("City").value).toBe("Lyon"));
  expect(field("Name").value).toBe("Ada!");
});
