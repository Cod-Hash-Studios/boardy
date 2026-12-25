import { hasLocale } from "next-intl";
import { PageBanner } from "@/components/page-banner";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getRequestPathname, getServerSession } from "@/lib/auth/session";
import { FullMessages } from "@/providers/full-messages";

/**
 * Requires a session, outside the app's shell: the invitation is the page, whichever organization
 * the session has active.
 */
export default async function InvitationLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const user = await getServerSession();

  if (!user) {
    const next = await getRequestPathname();
    redirect({ href: { pathname: "/login", query: next ? { next } : undefined }, locale });
    return null;
  }

  return (
    <FullMessages>
      <div className="flex min-h-screen flex-col">
        <PageBanner />
        {children}
      </div>
    </FullMessages>
  );
}
