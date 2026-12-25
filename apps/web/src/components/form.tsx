"use client";

import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  createContext,
  type FocusEvent,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type FieldPath,
  type FieldValues,
  type FormState,
  get,
  type UseFormProps,
  type UseFormReturn,
  useForm,
} from "react-hook-form";
import { onScreen } from "@/components/form-outcome";
import { LiveRegion } from "@/components/live-region";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { cn } from "@/lib/utils";

/** Field name to control id, for the error summary's links. */
type Registry = Map<string, string>;
const FieldRegistry = createContext<Registry | null>(null);

const Submitting = createContext(false);

/** `FormField` registers its control here so the error summary can link to it. */
export function useRegisterField(name: string, id: string) {
  const registry = useContext(FieldRegistry);
  useEffect(() => {
    if (!registry) return;
    registry.set(name, id);
    return () => void registry.delete(name);
  }, [registry, name, id]);
}

/**
 * The form's live state. `formState` is a render snapshot, so a save that resets then leaves
 * would still read dirty. The one reader of react-hook-form's private `_formState`.
 */
export function formStateNow<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
): Readonly<FormState<TValues>> {
  return form.control._formState;
}

function errorOfControl<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  registry: Registry,
  id: string,
): string | undefined {
  const { errors } = formStateNow(form);
  for (const [name, controlId] of registry) {
    if (controlId === id) return (get(errors, name) as { message?: string } | undefined)?.message;
  }
  return undefined;
}

/** The first error in render order, but only if its control already holds the focus. */
function firstErrorFocused<TValues extends FieldValues>(
  form: UseFormReturn<TValues>,
  registry: Registry,
): string {
  const { errors } = formStateNow(form);
  for (const [name, id] of registry) {
    const message = (get(errors, name) as { message?: string } | undefined)?.message;
    if (!message) continue;
    return document.getElementById(id) === document.activeElement ? message : "";
  }
  return "";
}

const SUMMARY_FROM = 3;

/**
 * `useForm` with the kit's fixed timing: validate on submit, then on blur, never while typing.
 * A field in error clears as soon as its value passes, before blur.
 */
export function useAppForm<TValues extends FieldValues>(
  options: Omit<UseFormProps<TValues>, "mode" | "reValidateMode" | "shouldFocusError">,
): UseFormReturn<TValues> {
  const form = useForm<TValues>({
    ...options,
    mode: "onSubmit",
    reValidateMode: "onBlur",
    shouldFocusError: true,
  });
  const { resolver, context } = options;
  const { watch, getFieldState, getValues, clearErrors } = form;
  useEffect(() => {
    if (!resolver) return;
    const subscription = watch((values, { name, type }) => {
      if (type !== "change" || !name || !getFieldState(name).error) return;
      const checked = get(values, name);
      void Promise.resolve(
        // The resolver checks the whole object. Only this field's error is read.
        resolver(values as TValues, context, {
          fields: {},
          shouldUseNativeValidation: false,
        }),
      ).then(({ errors }) => {
        // An async answer can land late, about an older value. Clear only for the value still there.
        if (!get(errors, name) && getFieldState(name).error && Object.is(getValues(name), checked))
          clearErrors(name);
      });
    });
    return () => subscription.unsubscribe();
  }, [resolver, context, watch, getFieldState, getValues, clearErrors]);
  return form;
}

/**
 * Every form of the app.
 *
 * A refused submit focuses the field in error, which reads its error. When the focus was already
 * there (Enter in the field), nothing moves, so a hidden status region says the error instead.
 */
export function Form<TValues extends FieldValues>({
  form,
  onSubmit,
  requireChange = false,
  guard = true,
  className,
  children,
}: {
  form: UseFormReturn<TValues>;
  onSubmit: (values: TValues) => Promise<unknown> | unknown;
  /** Refuse a submit with nothing changed, saying so. */
  requireChange?: boolean;
  /** `false` for a form with nothing worth keeping, so leaving never asks. */
  guard?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("common.form");
  const registry = useRef<Registry>(new Map()).current;
  useEffect(() => {
    onScreen.add(form);
    return () => void onScreen.delete(form);
  }, [form]);
  // Read while rendering: react-hook-form updates only what a render read.
  const { errors, isDirty, isSubmitting } = form.formState;

  const handleSubmit = form.handleSubmit(async (values) => {
    if (requireChange && !isDirty) {
      form.setError("root", { message: t("unchanged") });
      return;
    }
    await onSubmit(values);
  });

  // The error is set before the focus moves, so a focus landing on a field in error
  // during the submit means it was read, and the status region stays silent.
  const [status, setStatus] = useState("");
  const movedToError = useRef(false);
  useEffect(() => {
    const subscription = form.watch(() => setStatus(""));
    return () => subscription.unsubscribe();
  }, [form]);
  function onFocus(event: FocusEvent<HTMLFormElement>) {
    if (errorOfControl(form, registry, event.target.id)) movedToError.current = true;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    movedToError.current = false;
    setStatus("");
    try {
      await handleSubmit(event);
    } finally {
      setStatus(movedToError.current ? "" : firstErrorFocused(form, registry));
    }
  }

  const inError = [...registry].flatMap(([name, id]) => {
    // `get`, not `errors[name]`: a nested field's name is a path, `address.city`.
    const message = (get(errors, name) as { message?: string } | undefined)?.message;
    return message ? [{ name, id, message }] : [];
  });

  return (
    <FieldRegistry.Provider value={registry}>
      <Submitting.Provider value={isSubmitting}>
        <form noValidate onSubmit={submit} onFocus={onFocus} className={className}>
          <LiveRegion className="sr-only">{status}</LiveRegion>
          {guard ? (
            <UnsavedChanges
              when={isDirty}
              // A change being saved is not unsaved: leaving while it is pending asks nothing.
              dirty={() => {
                const now = formStateNow(form);
                return now.isDirty && !now.isSubmitting;
              }}
            />
          ) : null}
          {inError.length >= SUMMARY_FROM ? (
            <Alert variant="destructive">
              <AlertTitle>{t("summary", { count: inError.length })}</AlertTitle>
              <AlertDescription>
                <ul className="flex list-disc flex-col gap-1 pl-4">
                  {inError.map(({ name, id, message }) => (
                    <li key={name}>
                      <a
                        href={`#${id}`}
                        onClick={(event) => {
                          event.preventDefault();
                          form.setFocus(name as FieldPath<TValues>);
                        }}
                      >
                        {message}
                      </a>
                    </li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}
          {errors.root?.message ? (
            <Alert variant="destructive">
              <AlertTitle>{errors.root.message}</AlertTitle>
            </Alert>
          ) : null}
          {children}
        </form>
      </Submitting.Provider>
    </FieldRegistry.Provider>
  );
}

/**
 * The submit of every `Form`: default size, hugging its label, pending while the form submits.
 * `incomplete` dims it, focusable, until the one field of a card of one action is well formed:
 * the sign-in's address, whose Enter then says what is missing (`auth-form.tsx`).
 */
export function FormSubmit({
  className,
  children,
  incomplete = false,
  ...props
}: Omit<ComponentProps<typeof Button>, "type" | "size" | "pending" | "disabled"> & {
  incomplete?: boolean;
}) {
  const submitting = useContext(Submitting);
  return (
    <Button
      type="submit"
      pending={submitting}
      disabled={incomplete}
      className={cn("self-start", className)}
      {...props}
    >
      {children}
    </Button>
  );
}
