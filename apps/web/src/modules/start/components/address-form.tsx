"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";

/** One address pasted, in what floats from its button: a page one likes, or an invitation. */
export function AddressForm({
  label,
  placeholder,
  refused,
  accepts,
  submit,
  onAddress,
}: {
  label: string;
  placeholder: string;
  /** Said under the field of an address it does not take. */
  refused: string;
  accepts: (address: string) => boolean;
  submit: string;
  onAddress: (address: string) => void;
}) {
  const form = useAppForm<{ address: string }>({
    resolver: zodResolver(z.object({ address: z.string().trim().refine(accepts, refused) })),
    defaultValues: { address: "" },
  });
  return (
    <Form
      form={form}
      guard={false}
      onSubmit={({ address }) => onAddress(address)}
      className="flex flex-col gap-(--spacing-form)"
    >
      <FormField control={form.control} name="address" label={label}>
        {(field, props) => (
          <Input
            {...field}
            {...props}
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder={placeholder}
          />
        )}
      </FormField>
      <FormSubmit className="w-full">{submit}</FormSubmit>
    </Form>
  );
}
