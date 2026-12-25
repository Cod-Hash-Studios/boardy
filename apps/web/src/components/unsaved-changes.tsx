"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

const DiscardDialog = dynamic(() => import("./discard-dialog").then((m) => m.DiscardDialog), {
  ssr: false,
});

/** A form inside a `ResponsiveDialog` reports its dirtiness here, so the dialog asks before closing. */
const DialogScope = createContext<((dirty: boolean) => void) | null>(null);

export const UnsavedScope = DialogScope.Provider;

type Ask = (proceed: () => void) => void;
/** The page's one guard: `leave` runs an act through the last form of those that hold the page. */
type PageGuardValue = { leave: Ask; hold: (ask: Ask) => () => void };
const PageGuard = createContext<PageGuardValue | null>(null);

const proceedAtOnce: Ask = (proceed) => proceed();

/** Holds the page's guard for acts that leave without a link, such as a sign-out. */
export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const [guard] = useState<PageGuardValue>(() => {
    const held = new Set<Ask>();
    return {
      leave: (proceed) => ([...held].at(-1) ?? proceedAtOnce)(proceed),
      hold: (ask) => {
        held.add(ask);
        return () => void held.delete(ask);
      },
    };
  });
  return <PageGuard.Provider value={guard}>{children}</PageGuard.Provider>;
}

/**
 * Runs an act that leaves the page once any unsaved form is discarded. Links need no call.
 *
 *   leave(() => switchTo(id))
 */
export function useLeaveGuard(): Ask {
  return useContext(PageGuard)?.leave ?? proceedAtOnce;
}

/** The part of the Navigation API the guard reads. Not every browser has it. */
type Traversal = Event & {
  navigationType: string;
  cancelable: boolean;
  destination: { key: string; url: string };
};
type NavigationLike = EventTarget & {
  traverseTo: (key: string) => { finished: Promise<unknown> };
};

function navigationOf(): NavigationLike | null {
  return (window as { navigation?: NavigationLike }).navigation ?? null;
}

/**
 * Asks before a form's unsaved changes are lost. `Form` renders it.
 *
 * `dirty` is read at the moment of the act, so a save that resets then leaves at once never asks,
 * though the guard stays mounted for a frame. Without the Navigation API, Back and Forward cannot
 * be held, so they move without asking.
 */
export function UnsavedChanges({ when, dirty }: { when: boolean; dirty?: () => boolean }) {
  const report = useContext(DialogScope);
  const router = useRouter();
  const guard = useContext(PageGuard);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const guardsPage = report === null && when;
  // Read at the moment of the act, not from the last render.
  const isDirty = useEffectEvent(() => dirty?.() ?? true);

  useEffect(() => {
    if (!report) return;
    report(when);
    return () => report(false);
  }, [report, when]);

  useEffect(() => {
    if (!guardsPage) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirty()) event.preventDefault();
    };
    // Capture phase: runs before the router's link handler, which then skips a prevented click.
    const click = (event: MouseEvent) => {
      const href = appLinkOf(event);
      if (href === null || !isDirty()) return;
      event.preventDefault();
      // The link's path is already localized, so `next/navigation`'s router, not the i18n one.
      setOpener(openerOf(document.activeElement));
      setLeaving(() => () => router.push(href));
    };
    // Back and Forward are held, then replayed on discard. The replayed traversal passes once.
    const navigation = navigationOf();
    let passing = false;
    const navigate = (event: Event) => {
      const traversal = event as Traversal;
      if (traversal.navigationType !== "traverse") return;
      if (passing) {
        passing = false;
        return;
      }
      if (!traversal.cancelable || !isDirty() || sameDocumentPart(traversal.destination.url))
        return;
      traversal.preventDefault();
      const key = traversal.destination.key;
      setOpener(openerOf(document.activeElement));
      setLeaving(() => () => {
        passing = true;
        navigation?.traverseTo(key).finished.catch(() => {
          passing = false;
        });
      });
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    navigation?.addEventListener("navigate", navigate);
    const asking: Ask = (proceed) => {
      if (!isDirty()) {
        proceed();
        return;
      }
      setOpener(openerOf(document.activeElement));
      setLeaving(() => proceed);
    };
    const release = guard?.hold(asking);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
      navigation?.removeEventListener("navigate", navigate);
      release?.();
    };
  }, [guardsPage, guard, router]);

  return (
    <DiscardChanges
      open={leaving !== null}
      returnTo={opener}
      onKeep={() => setLeaving(null)}
      onDiscard={() => {
        leaving?.();
        setLeaving(null);
      }}
    />
  );
}

/** A move within the page, a fragment at most, loses nothing. */
function sameDocumentPart(url: string): boolean {
  const target = new URL(url, window.location.href);
  return (
    target.origin === window.location.origin &&
    target.pathname === window.location.pathname &&
    target.search === window.location.search
  );
}

/** The app path a click leads to, or `null` for a click that leaves this page as it is. */
function appLinkOf(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download"))
    return null;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search)
    return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The control the focus goes back to once the question closes: the one that
 * asked or, asked from a menu's entry, which leaves with its menu, the menu's
 * trigger, which the menu names its popup from (`aria-controls`) while it is open.
 */
function openerOf(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const menu = active.closest('[role="menu"]');
  if (!menu) return active;
  for (const trigger of document.querySelectorAll<HTMLElement>("[aria-controls]"))
    if (menu.id && trigger.getAttribute("aria-controls") === menu.id) return trigger;
  return null;
}

/**
 * The question itself: keep editing, the default, or discard. `returnTo` is
 * where the focus goes back once it closes, when the control that opened it
 * is gone: the primitive returns it to what was focused as it opened, a menu's entry
 * that closed with its menu, and the focus would fall to the page's body.
 */
export function DiscardChanges({
  open,
  returnTo = null,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  returnTo?: HTMLElement | null;
  onKeep: () => void;
  onDiscard: () => void;
}): ReactNode {
  // Loaded as it is first asked, and kept for its exit: the root layout
  // mounts this question on every page, which almost never asks it.
  const [asked, setAsked] = useState(open);
  if (open && !asked) setAsked(true);
  if (!asked) return null;
  return <DiscardDialog open={open} returnTo={returnTo} onKeep={onKeep} onDiscard={onDiscard} />;
}
