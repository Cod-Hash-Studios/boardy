import { expect, it } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { act, screen, within } from "@testing-library/react";
import { Form, useAppForm } from "@/components/form";
import { useOutcome } from "@/hooks/use-outcome";
import { AuthCallError } from "@/lib/auth/errors";
import { messageOf, renderWithProviders } from "./helpers/render";

const t = messageOf();

function placeOf(text: string): string {
  const element = screen.getByText(text);
  if (element.closest("[data-slot=page-banner]")) return "page banner";
  if (element.closest("[data-slot=toast]")) return "toast";
  if (element.closest("form")) return "form";
  return "elsewhere";
}

type Say = ReturnType<typeof useOutcome>;

let captured: Say | undefined;

function Probe({ namespace }: { namespace?: Parameters<typeof useOutcome>[0] }) {
  captured = useOutcome(namespace);
  return null;
}

function sayIn(namespace?: Parameters<typeof useOutcome>[0]): Say {
  captured = undefined;
  renderWithProviders(<Probe namespace={namespace} />);
  if (!captured) throw new Error("the probe did not render");
  return captured;
}

it("says a success and answers the act's value", async () => {
  const say = sayIn();
  let outcome: unknown;
  await act(async () => {
    outcome = await say(Promise.resolve(42), { done: "Saved" });
  });
  expect(outcome).toEqual({ value: 42 });
  expect(await screen.findByText("Saved")).toBeTruthy();
});

it("says our API's refusal through useErrorMessage, and answers null", async () => {
  const say = sayIn();
  const refused = new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" });
  let outcome: unknown;
  await act(async () => {
    outcome = await say(Promise.reject(refused), { done: "Saved" });
  });
  expect(outcome).toBeNull();
  expect(await screen.findByText(t("common.errors.FORBIDDEN"))).toBeTruthy();
  expect(placeOf(t("common.errors.FORBIDDEN"))).toBe("page banner");
  expect(screen.queryByText("Saved")).toBeNull();
});

it("takes the page's failure down once the next act starts", async () => {
  const say = sayIn();
  const refused = new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" });
  await act(async () => {
    await say(Promise.reject(refused));
  });
  expect(await screen.findByText(t("common.errors.FORBIDDEN"))).toBeTruthy();
  await act(async () => {
    await say(Promise.resolve(1));
  });
  expect(screen.queryByText(t("common.errors.FORBIDDEN"))).toBeNull();
});

let formSay: Say | undefined;
function FormProbe() {
  formSay = useOutcome();
  const form = useAppForm<{ name: string }>({ defaultValues: { name: "" } });
  return (
    <Form
      form={form}
      onSubmit={async () => {
        await formSay?.(
          Promise.reject(new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" })),
          { form },
        );
      }}
    >
      <button type="submit">Send</button>
    </Form>
  );
}

it("says a form's failure at the top of the form, not on the page", async () => {
  renderWithProviders(<FormProbe />);
  await act(async () => {
    screen.getByRole("button", { name: "Send" }).click();
  });
  const alert = await screen.findByRole("alert");
  expect(within(alert).queryByText(t("common.errors.FORBIDDEN"))).not.toBeNull();
  expect(placeOf(t("common.errors.FORBIDDEN"))).toBe("form");
});

it("says a Better Auth refusal in auth.errors", async () => {
  const say = sayIn();
  await act(async () => {
    await say(Promise.reject(new AuthCallError({ code: "ORGANIZATION_NOT_FOUND", status: 400 })));
  });
  expect(await screen.findByText(t("auth.errors.organizationNotFound"))).toBeTruthy();
});

it("leaves a refusal the screen answered itself unsaid", async () => {
  const say = sayIn();
  const refused = new ApiRequestError({ message: "", status: 400, code: "VALIDATION_ERROR" });
  await act(async () => {
    await say(Promise.reject(refused), { handled: () => true });
  });
  expect(screen.queryByText(t("common.errors.VALIDATION_ERROR"))).toBeNull();
});
