"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { type ReactNode, useEffect, ViewTransition } from "react";
import { usePathname } from "@/i18n/navigation";

/**
 * How a screen of the app replaces the last, by the
 * type its navigation carries: `nav-forward` pushes it in from the right
 * over the last, `nav-back` takes it back out to the right, `nav-tab`
 * crossfades between the sidebar's destinations. A navigation of none —
 * a link inside a screen, a refresh — keeps still, but the browser's Back
 * and Forward, which carry no type: `NavigationDirection` names theirs on
 * the document, and `globals.css` reads it.
 */
export const TRANSITION = {
  forward: ["nav-forward"],
  back: ["nav-back"],
  tab: ["nav-tab"],
} as const satisfies Record<string, readonly string[]>;

const ENTER = {
  "nav-forward": "push-in",
  "nav-back": "pop-under",
  "nav-tab": "fade-in",
  default: "traverse-in",
};
const EXIT = {
  "nav-forward": "push-under",
  "nav-back": "pop-out",
  "nav-tab": "fade-out",
  default: "traverse-out",
};

/**
 * The screen beneath the shell, keyed by its path so that each navigation
 * is an exit and an entrance, on a surface of its own: its snapshot is
 * opaque, so the screen pushed in covers the one beneath rather than
 * showing through it. The settings are one surface whose sections replace
 * each other inside it: keyed by their segment, it stays as they change.
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  const path = usePathname();
  const segment = useSelectedLayoutSegment();
  const pathname = segment === "settings" ? segment : path;
  return (
    <>
      <NavigationDirection />
      <ViewTransition key={pathname} enter={ENTER} exit={EXIT} update="none" default="none">
        <div className="bg-background glass:md:bg-transparent">{children}</div>
      </ViewTransition>
    </>
  );
}

let dismissing = false;

/** The next Back is a view the finger already took away (`DragToDismiss`). */
export function markDismissed() {
  dismissing = true;
}

type Direction = "back" | "forward" | "dismiss" | "skip";

function name(direction: Direction | null) {
  const root = document.documentElement;
  if (direction) root.dataset.navDirection = direction;
  else delete root.dataset.navDirection;
}

function traverse(hasUAVisualTransition: boolean, back: boolean) {
  // The browser drew its own Back (Safari's edge swipe): a second one would play it twice.
  if (hasUAVisualTransition) name("skip");
  else if (dismissing) name("dismiss");
  else name(back ? "back" : "forward");
  dismissing = false;
}

interface NavigateEventLike extends Event {
  navigationType: string;
  hasUAVisualTransition?: boolean;
  destination: { index: number };
}
interface NavigationLike extends EventTarget {
  currentEntry: { index: number } | null;
}

/**
 * Names on `<html>` the direction of a Back or a Forward, which no
 * `transitionTypes` reaches, and clears it on any other navigation. The
 * Navigation API says which way a traversal goes; without it, a `popstate`
 * is read as a Back, the common one.
 */
function NavigationDirection() {
  useEffect(() => {
    const navigation = (window as { navigation?: NavigationLike }).navigation;
    if (navigation) {
      const onNavigate = (event: Event) => {
        const { navigationType, hasUAVisualTransition, destination } = event as NavigateEventLike;
        if (navigationType !== "traverse") return name(null);
        traverse(
          hasUAVisualTransition ?? false,
          destination.index < (navigation.currentEntry?.index ?? 0),
        );
      };
      navigation.addEventListener("navigate", onNavigate);
      return () => navigation.removeEventListener("navigate", onNavigate);
    }
    const onPopState = (event: PopStateEvent) =>
      traverse((event as { hasUAVisualTransition?: boolean }).hasUAVisualTransition ?? false, true);
    const onClick = () => name(null);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
