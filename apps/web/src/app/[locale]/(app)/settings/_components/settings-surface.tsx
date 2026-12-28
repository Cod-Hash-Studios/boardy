"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { useAppLocale } from "@/hooks/use-app-locale";
import { getPathname, useRouter } from "@/i18n/navigation";
import { SettingsNav, SettingsNavMenu } from "./settings-nav";

interface NavigationLike {
  currentEntry: { index: number } | null;
  entries: () => { url: string | null }[];
}

/**
 * Closing goes back to the page the settings were opened over, the entry
 * before them, which their sections replace rather than stack. Opened from
 * nowhere in the app — a link from an email, a typed address — or where the
 * Navigation API is missing, it goes to the dashboard.
 */
function useClose() {
  const router = useRouter();
  const locale = useAppLocale();
  return () => {
    const navigation = (window as { navigation?: NavigationLike }).navigation;
    const index = navigation?.currentEntry?.index ?? 0;
    const previous = index > 0 ? navigation?.entries()[index - 1]?.url : null;
    const settings = getPathname({ href: "/settings", locale });
    if (previous) {
      const url = new URL(previous);
      if (url.origin === window.location.origin && !url.pathname.startsWith(settings))
        return router.back();
    }
    router.push("/dashboard");
  };
}

/** What opens over a page and shuts on Escape, a name under the pointer left out. */
const OVER = "[data-open]:is([role=dialog], [role=alertdialog], [role=menu], [role=listbox])";

/**
 * Leaves what lies under the settings, up to the app's shell, out of reach
 * of the keyboard and of a screen reader while they are open; what floats
 * above them, portaled to `<body>` — a dialog they open, a menu, a toast —
 * stays within reach.
 */
function useModal(surface: RefObject<HTMLDivElement | null>, onEscape: () => void) {
  const leave = useRef(onEscape);
  leave.current = onEscape;
  // As they are drawn, not after: a key pressed at once would go to the menu that opened them.
  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    const muted: Element[] = [];
    for (let node: Element | null = element; node?.parentElement; node = node.parentElement) {
      const parent: Element = node.parentElement;
      for (const sibling of parent.children)
        if (sibling !== node && !sibling.hasAttribute("inert")) {
          sibling.setAttribute("inert", "");
          muted.push(sibling);
        }
      if (parent.matches("[data-slot=sidebar-wrapper]")) break;
    }
    // One scroll, the section's: the page beneath keeps still, even once the
    // section's own end is reached.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    // Heard from the page too, which has the focus after a press on what takes none. A dialog or a
    // menu open over them has Escape first, before it took the focus too: read before it shuts.
    let isCovered = false;
    const onAnyKey = ({ target }: KeyboardEvent) => {
      const holder = target instanceof Element && !element.contains(target) ? target : null;
      isCovered = Boolean(document.querySelector(OVER) ?? holder?.closest("[data-open]"));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !isCovered) leave.current();
    };
    document.addEventListener("keydown", onAnyKey, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onAnyKey, true);
      document.removeEventListener("keydown", onKeyDown);
      root.style.overflow = overflow;
      for (const sibling of muted) sibling.removeAttribute("inert");
    };
  }, [surface]);
}

/**
 * The settings, one immersive surface over the app: it fills the screen, 8px clear of a computer's edges over the
 * app's shell dimmed, its navigation on the left in two groups, held still,
 * and the section on the right, the one thing that scrolls, which takes the
 * focus as it opens, its title and the close button on one line at its top. It is drawn on the
 * server with its section, unlike a portaled dialog, and enters as a dialog
 * does, on the motion tokens. Each section is a route; Escape, the close
 * button and Back leave.
 */
export function SettingsSurface({ children }: { children: ReactNode }) {
  const t = useTranslations("common.settings");
  const close = useClose();
  const titleId = useId();
  const surface = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLDivElement>(null);
  useModal(surface, close);
  useLayoutEffect(() => section.current?.focus({ preventScroll: true }), []);

  return (
    <>
      <div
        aria-hidden
        className="fixed inset-0 z-40 modal-scrim animate-in duration-(--duration-base) ease-out fade-in-0"
      />
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-slot="settings-surface"
        // SET · Main: nearly the whole screen, a margin clear of a computer's edges, its navigation
        // a Block of its own beside the section, which keeps the reading measure in its middle.
        className="fixed inset-0 z-40 flex animate-in overflow-hidden modal-surface duration-(--duration-base) ease-out fade-in-0 zoom-in-95 md:inset-3 md:gap-3 md:rounded-window md:p-3"
      >
        <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto overscroll-contain rounded-surface bg-muted p-3 md:flex">
          <p id={titleId} className="sr-only">
            {t("title")}
          </p>
          <SettingsNav />
        </aside>
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex h-(--size-header) shrink-0 items-center gap-2 px-(--spacing-page) md:absolute md:end-4 md:top-4 md:z-20 md:h-auto md:px-0">
            <SettingsNavMenu className="md:hidden" />
            <Hint label={t("close")}>
              <Button variant="ghost" size="icon" className="ms-auto" onClick={close}>
                <XIcon />
              </Button>
            </Hint>
          </div>
          <div
            ref={section}
            tabIndex={-1}
            className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-(--spacing-page) pb-12 outline-none md:px-8 md:pt-8"
          >
            {children}
          </div>
        </div>
      </div>
    </>
  );
}
