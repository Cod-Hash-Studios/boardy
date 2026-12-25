import { hasLocale } from "next-intl";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

/** An address kept by links and bookmarks: it opens the person's profile in the settings, its query kept. */
export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  redirect({
    href: { pathname: "/settings/profile", query },
    locale: hasLocale(routing.locales, locale) ? locale : routing.defaultLocale,
  });
}
