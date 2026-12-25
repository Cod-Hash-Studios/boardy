"use client";

import { LocaleSwitcher } from "@/components/locale-switcher";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useOutcome } from "@/hooks/use-outcome";
import { useUpdateLocale } from "@/modules/account/hooks";
import { NotificationBell } from "@/modules/notifications/components/notification-bell";

/**
 * The app shell's header on a phone, held at the top as the page scrolls:
 * the trigger of the sidebar's sheet, the notifications and the language,
 * raised only while the page scrolls under it (`scroll-shadow`). A computer
 * has none: the sidebar's head holds the same controls,
 * and each screen's `PageHeader` is the bar at the top of the page. Its height is `--size-header`, which
 * the document's `scroll-padding-top` keeps clear for a focused element
 * (`globals.css`).
 */
export function AppHeader() {
  const say = useOutcome();
  const update = useUpdateLocale();
  return (
    <header className="sticky top-0 z-10 flex h-(--size-header) shrink-0 items-center gap-2 bg-background px-(--spacing-page) scroll-shadow md:hidden">
      <SidebarTrigger />
      <div className="ml-auto flex items-center gap-1">
        <NotificationBell />
        <LocaleSwitcher
          // Saves the account's language for its emails. On a refusal the page keeps its language.
          onChange={async (locale) => (await say(update.mutateAsync(locale))) !== null}
        />
      </div>
    </header>
  );
}
