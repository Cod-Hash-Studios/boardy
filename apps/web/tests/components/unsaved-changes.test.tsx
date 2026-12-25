import { afterEach, describe, expect, it } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Form, useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { LeaveGuardProvider, UnsavedChanges, useLeaveGuard } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

function Page({ dirty }: { dirty: boolean }) {
  return (
    <>
      <UnsavedChanges when={dirty} />
      <a href="/fr/compte?tab=profile">Account</a>
      <a href="https://example.com/">Elsewhere</a>
    </>
  );
}

function LeavingAct({ onLeave }: { onLeave: () => void }) {
  const leave = useLeaveGuard();
  return (
    <button type="button" onClick={() => leave(onLeave)}>
      Switch
    </button>
  );
}

function MenuAct() {
  const leave = useLeaveGuard();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Account menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => leave(() => {})}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function clickWent(name: string): boolean {
  const link = screen.getByRole("link", { name });
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  // Read after the guard's capture, then prevented, since happy-dom would navigate regardless.
  let prevented = false;
  link.addEventListener(
    "click",
    (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    },
    { once: true },
  );
  act(() => {
    link.dispatchEvent(click);
  });
  return !prevented;
}

describe("UnsavedChanges on a page", () => {
  it("asks before a link of the app leaves an unsaved change, and follows it once discarded", async () => {
    const { router } = renderWithProviders(<Page dirty />);

    expect(clickWent("Account")).toBe(false);
    await screen.findByRole("alertdialog", { name: t("common.unsaved.title") });
    await userEvent.click(screen.getByRole("button", { name: t("common.unsaved.discard") }));
    await waitFor(() =>
      expect(router).toEqual([{ method: "push", href: "/fr/compte?tab=profile" }]),
    );
  });

  it("asks before an act that leaves the page, and runs it once discarded", async () => {
    const ran: string[] = [];
    renderWithProviders(
      <LeaveGuardProvider>
        <UnsavedChanges when />
        <LeavingAct onLeave={() => ran.push("switched")} />
      </LeaveGuardProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    await screen.findByRole("alertdialog", { name: t("common.unsaved.title") });
    expect(ran).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: t("common.unsaved.discard") }));
    expect(ran).toEqual(["switched"]);
  });

  it("still asks once another of the page's forms has nothing left to lose", async () => {
    let left = 0;
    const page = (other: boolean) => (
      <LeaveGuardProvider>
        <UnsavedChanges when />
        <UnsavedChanges when={other} />
        <LeavingAct onLeave={() => left++} />
      </LeaveGuardProvider>
    );
    const { rerender } = renderWithProviders(page(true));
    rerender(page(false));
    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    await screen.findByRole("alertdialog", { name: t("common.unsaved.title") });
    expect(left).toBe(0);
  });

  it("stays on the page when the person keeps editing", async () => {
    const { router } = renderWithProviders(<Page dirty />);
    clickWent("Account");
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.keep") }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(router).toEqual([]);
  });

  it("gives the focus back to the menu's trigger when the act was asked from a menu", async () => {
    // The menu closes, so the entry the focus would return to is gone.
    renderWithProviders(
      <LeaveGuardProvider>
        <UnsavedChanges when />
        <MenuAct />
      </LeaveGuardProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.keep") }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Account menu" })),
    );
  });

  it("lets a clean form's page, and a link to another site, go without asking", () => {
    renderWithProviders(<Page dirty={false} />);
    expect(clickWent("Account")).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves a link to another site to the browser's own question", () => {
    renderWithProviders(<Page dirty />);
    expect(clickWent("Elsewhere")).toBe(true);
  });

  it("has the browser ask before the document is left, only while a change is unsaved", () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { rerender } = renderWithProviders(<Page dirty />);
    expect(leave()).toBe(true);
    rerender(<Page dirty={false} />);
    expect(leave()).toBe(false);
  });
});

/** happy-dom lacks the Navigation API: a traversal is a cancelable `navigate` event. */
function installNavigation() {
  const target = new EventTarget();
  const traversed: string[] = [];
  /** Returns whether the browser went, its event not cancelled. */
  const traverse = (key: string, url = "http://localhost:3000/fr/elements") => {
    const event = Object.assign(new Event("navigate", { cancelable: true }), {
      navigationType: "traverse",
      destination: { key, url },
    });
    act(() => {
      target.dispatchEvent(event);
    });
    if (!event.defaultPrevented) traversed.push(key);
    return !event.defaultPrevented;
  };
  const navigation = Object.assign(target, {
    traverseTo: (key: string) => {
      traverse(key);
      return { finished: Promise.resolve() };
    },
  });
  Object.defineProperty(window, "navigation", { value: navigation, configurable: true });
  return { traverse, traversed };
}

afterEach(() => {
  Reflect.deleteProperty(window, "navigation");
});

describe("UnsavedChanges and the browser's Back and Forward", () => {
  it("asks before Back leaves an unsaved change, and goes once discarded", async () => {
    const { traverse, traversed } = installNavigation();
    renderWithProviders(<Page dirty />);

    expect(traverse("previous")).toBe(false);
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.discard") }));
    expect(traversed).toEqual(["previous"]);
    expect(traverse("previous")).toBe(false);
  });

  it("stays when the person keeps editing, and lets a clean page or a move within the page go", async () => {
    const { traverse, traversed } = installNavigation();
    const { rerender } = renderWithProviders(<Page dirty />);
    expect(traverse("previous")).toBe(false);
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.keep") }));
    expect(traversed).toEqual([]);
    expect(traverse("anchor", `${window.location.origin}${window.location.pathname}#top`)).toBe(
      true,
    );
    rerender(<Page dirty={false} />);
    expect(traverse("previous")).toBe(true);
  });
});

function SavedForm({ after }: { after?: () => void }) {
  const form = useAppForm<{ name: string }>({ defaultValues: { name: "" } });
  return (
    <>
      <Form
        form={form}
        onSubmit={(values) => {
          form.reset(values);
          after?.();
        }}
      >
        <Input aria-label="Name" {...form.register("name")} />
        <Button type="submit">Save</Button>
        <Button type="button" onClick={() => form.reset()}>
          Reset
        </Button>
      </Form>
      <a href="/fr/compte">Account</a>
    </>
  );
}

describe("a form of the kit guards what was typed", () => {
  it("asks while it is dirty, and no longer once reset", async () => {
    renderWithProviders(<SavedForm />);
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    expect(clickWent("Account")).toBe(false);
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.keep") }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(clickWent("Account")).toBe(true);
  });

  it("leaves without asking right after a save, though the guard has not rendered since", async () => {
    // The save resets the form and navigates in the same act, before the guard renders again.
    const { traverse, traversed } = installNavigation();
    renderWithProviders(<SavedForm after={() => traverse("previous")} />);
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(traversed).toEqual(["previous"]));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

function PendingSave({
  pending,
  onSettled,
}: {
  pending: Promise<unknown>;
  onSettled: (wentOn: boolean) => void;
}) {
  const form = useAppForm<{ name: string }>({ defaultValues: { name: "" } });
  const say = useOutcome();
  const router = useRouter();
  return (
    <Form
      form={form}
      onSubmit={async (values) => {
        const saved = await say(pending, { done: "Saved", form });
        if (saved) {
          form.reset(values);
          router.push("/account");
        }
        onSettled(saved !== null);
      }}
    >
      <Input aria-label="Name" {...form.register("name")} />
      <Button type="submit">Save</Button>
    </Form>
  );
}

function pendingSave() {
  let settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void } = {
    resolve: () => {},
    reject: () => {},
  };
  const pending = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  let settled: (wentOn: boolean) => void = () => {};
  const wentOn = new Promise<boolean>((resolve) => {
    settled = resolve;
  });
  const page = (shown: boolean) => (
    <>
      {shown ? <PendingSave pending={pending} onSettled={settled} /> : null}
      <a href="/fr/compte">Account</a>
    </>
  );
  return { settle, wentOn, page };
}

describe("a form whose save is pending", () => {
  it("lets the person leave without asking, confirms the save once it answers, and never brings them back", async () => {
    const { traverse } = installNavigation();
    const save = pendingSave();
    const { router, rerender } = renderWithProviders(save.page(true));
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(clickWent("Account")).toBe(true);
    expect(traverse("previous")).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    rerender(save.page(false));
    save.settle.resolve("saved");
    expect(await save.wentOn).toBe(false);
    expect(router).toEqual([]);
    // Still said: an unconfirmed creation could be made twice.
    expect(await screen.findByText("Saved")).not.toBeNull();
  });

  it("says a save refused once its form has left, in a toast that stays", async () => {
    const save = pendingSave();
    const { router, rerender } = renderWithProviders(save.page(true));
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    rerender(save.page(false));
    save.settle.reject(new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" }));

    expect(await save.wentOn).toBe(false);
    expect(router).toEqual([]);
    // The form's top is gone: unsaid, the person would believe it saved.
    expect((await screen.findAllByText(t("common.errors.FORBIDDEN"))).length).toBeGreaterThan(0);
    // It stays until dismissed: the toast that leaves on its own has no close.
    expect(screen.queryByRole("button", { name: t("common.ui.dismiss") })).not.toBeNull();
  });
});
