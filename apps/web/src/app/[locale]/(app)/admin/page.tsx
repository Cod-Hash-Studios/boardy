import { hasLocale } from "next-intl";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { requirePlatformAdminPage } from "@/lib/auth/session";

/** The operator's area opens on the accounts, the query kept: it names the organization shown. */
export default async function AdminIndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdminPage();
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  redirect({
    href: { pathname: "/admin/users", query },
    locale: hasLocale(routing.locales, locale) ? locale : routing.defaultLocale,
  });
}
