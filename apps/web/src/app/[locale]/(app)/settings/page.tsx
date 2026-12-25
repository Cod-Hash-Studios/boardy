import { hasLocale } from "next-intl";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

/** The settings open on the person's profile, the query kept: it names the organization shown. */
export default async function SettingsPage({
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
