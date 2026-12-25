import { isTimeZone } from "@app/types";
import { cookies } from "next/headers";
import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { MODULE_DOMAINS, PLATFORM_DOMAINS } from "./domains";
import { formats } from "./formats";
import { onIntlError } from "./on-error";
import { routing } from "./routing";
import { TIME_ZONE_COOKIE } from "./time-zone";

const DEFAULT_TIME_ZONE = "UTC";

// Each domain is one namespace, so two files cannot hold one key.
// A listed domain with no file fails the import rather than ship untranslated keys.
async function loadMessages(locale: string) {
  const messages: Record<string, unknown> = {};
  for (const domain of PLATFORM_DOMAINS)
    messages[domain] = (await import(`../../messages/${locale}/${domain}.json`)).default;
  for (const domain of MODULE_DOMAINS)
    messages[domain] = (await import(`../modules/${domain}/messages/${locale}.json`)).default;
  return messages;
}

/** Browser time zone sent by `TimeZoneSync`, UTC until known. */
async function resolveTimeZone(): Promise<string> {
  const value = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
  return value && isTimeZone(value) ? value : DEFAULT_TIME_ZONE;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  return {
    locale,
    messages: await loadMessages(locale),
    // Server and client share one zone: the browser's once known, UTC before.
    timeZone: await resolveTimeZone(),
    // Pinned per request, or a relative time near a unit boundary hydrates differently.
    now: new Date(),
    // Forwarded to the browser automatically, unlike `onError`.
    formats,
    // A function cannot cross the RSC boundary, so `providers/intl-provider.tsx` sets it again.
    onError: onIntlError,
  };
});
