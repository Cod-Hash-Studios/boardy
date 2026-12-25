"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  type LucideIcon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { STATUS_TINT, type Status } from "@/components/ui/status";
import { usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

type Show = (message: string | null) => void;
const Message = createContext<string | null>(null);
const Setter = createContext<Show | null>(null);

/** Holds the page's one failure message, which belongs to no field or form. A new page clears it. */
export function PageBannerProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const pathname = usePathname();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page takes the message down.
  useEffect(() => setMessage(null), [pathname]);
  return (
    <Setter.Provider value={setMessage}>
      <Message.Provider value={message}>{children}</Message.Provider>
    </Setter.Provider>
  );
}

export function usePageBanner(): Show {
  const show = useContext(Setter);
  if (!show) throw new Error("usePageBanner() needs a PageBannerProvider above it");
  return show;
}

/**
 * Shows a sentence the screen worded itself on the page's banner.
 * It lives here, not beside `say()`, because `FlashToast` on public pages has no namespace for `say()`.
 */
export function useFailure(): (message: string) => void {
  return usePageBanner();
}

/** Read by sticky headers below the banner and by the scroll padding. */
const BANNER_HEIGHT = "--page-banner-height";

/**
 * The page's message, placed by each route group's layout.
 * It sticks to the top of the view instead of scrolling there, so the control acted from stays visible.
 */
export function PageBanner({ className }: { className?: string }) {
  const message = useContext(Message);
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = banner.current;
    if (!message || !element) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty(BANNER_HEIGHT, `${element.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(BANNER_HEIGHT);
    };
  }, [message]);
  if (!message) return null;
  // An opaque surface behind it: the status tint is translucent and content scrolls under it.
  return (
    <div ref={banner} className={cn("sticky top-0 z-10 bg-background", className)}>
      <StatusBanner status="destructive">{message}</StatusBanner>
    </div>
  );
}

const ICONS: Record<Status, LucideIcon> = {
  destructive: OctagonXIcon,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
  info: InfoIcon,
};

/** The banner's look. Other statuses let a page state a lasting condition, such as a trial ending. */
export function StatusBanner({
  status,
  children,
  ref,
}: {
  status: Status;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const Icon = ICONS[status];
  return (
    <div
      ref={ref}
      data-slot="page-banner"
      role={status === "destructive" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-2 px-(--spacing-page) py-3 type-body",
        STATUS_TINT[status],
      )}
    >
      <Icon aria-hidden="true" className="size-(--size-icon-sm) shrink-0" />
      {children}
    </div>
  );
}
