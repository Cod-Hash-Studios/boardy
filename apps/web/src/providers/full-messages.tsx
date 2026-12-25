import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTimeZone } from "next-intl/server";
import { TimeZoneSync } from "@/components/time-zone-sync";

/**
 * Adds every message domain and the time zone sync for each route group but `(marketing)`.
 * `apps/web/tests/i18n.test.ts` fails when a group's layout does not render it.
 * use-intl replaces the enclosing `messages` rather than merging them.
 */
export async function FullMessages({ children }: { children: React.ReactNode }) {
  const [messages, timeZone] = await Promise.all([getMessages(), getTimeZone()]);
  return (
    <NextIntlClientProvider messages={messages}>
      <TimeZoneSync current={timeZone} />
      {children}
    </NextIntlClientProvider>
  );
}
