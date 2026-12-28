import { desktopOpenAddress } from "@app/types/modules/auth/desktop-links";
import { useDesktopApp } from "@/stores/desktop-app";

/** How a page of the product came to be shown, as the browser says it. */
export interface Arrival {
  /** The person's choice in this browser, `null` where the app is not known (`stores/desktop-app.ts`). */
  opens: boolean | null;
  /** The page to open, without its origin. */
  path: string;
  /** The Navigation Timing entry's type; `null` for a page reached inside the document. */
  navigation: NavigationTimingType | null;
  origin: string;
  referrer: string;
  userAgent: string;
  touchPoints: number;
  framed: boolean;
}

/** Electron names itself in every page's user agent: a page already in the app stays there. */
const IN_AN_APP = /\bElectron\//;
const HANDHELD = /Mobi|Android|iPhone|iPad/;
/** An iPad says that it is a Mac, whose screens take no touch. */
const isHandheld = ({ userAgent, touchPoints }: Pick<Arrival, "userAgent" | "touchPoints">) =>
  HANDHELD.test(userAgent) || (userAgent.includes("Macintosh") && touchPoints > 1);

/**
 * The desktop app's link for a page the person has just opened from elsewhere, or `null` when it
 * stays in the browser. A page opened from the product itself stays too: they are at work here.
 */
export function handOffOf(arrival: Arrival): string | null {
  const { opens, path, navigation, origin, referrer, userAgent, framed } = arrival;
  if (opens !== true || navigation !== "navigate" || framed) return null;
  if (IN_AN_APP.test(userAgent) || isHandheld(arrival)) return null;
  if (URL.canParse(referrer) && new URL(referrer).origin === origin) return null;
  return desktopOpenAddress(path);
}

/**
 * Whether this machine may have the app, for an address made to open it: a Mac, out of the app
 * itself, whose person did not choose the browser.
 */
export function mayOpenApp(): boolean {
  void useDesktopApp.persist?.rehydrate();
  const { userAgent, maxTouchPoints: touchPoints } = navigator;
  return (
    useDesktopApp.getState().opens !== false &&
    userAgent.includes("Macintosh") &&
    !IN_AN_APP.test(userAgent) &&
    !isHandheld({ userAgent, touchPoints }) &&
    window.self === window.top
  );
}
