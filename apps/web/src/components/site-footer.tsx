import { useTranslations } from "next-intl";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { Link } from "@/i18n/navigation";
import { LEGAL_PAGES } from "@/i18n/public-pages";

/**
 * The legal pages a visitor looks for. The account's deletion stays in the account's settings: its
 * public page served the app stores, and Boardy ships no native app.
 * The cookies stay: withdrawing a consent must be as easy to reach as giving it, from every page.
 */
const LINKS = [
  "legal",
  "privacy",
  "terms",
  "cookies",
] as const satisfies readonly (keyof typeof LEGAL_PAGES)[];

/** Every page's footer. Its labels are in `common`, the one namespace the root layout sends. */
export function SiteFooter({ analyticsKey }: { analyticsKey: string | undefined }) {
  const t = useTranslations("common.footer");
  return (
    <footer
      data-slot="site-footer"
      className="flex flex-col items-center gap-2 px-(--spacing-page) py-6"
    >
      <nav aria-label={t("label")}>
        <ul className="type-caption flex flex-wrap justify-center gap-x-(--spacing-section) gap-y-2">
          {LINKS.map((key) => (
            <li key={key}>
              <Link
                href={LEGAL_PAGES[key].pathname}
                className="text-muted-foreground hover:text-foreground relative touch-target underline-offset-4 hover:underline"
              >
                {t(key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <AnalyticsConsent analyticsKey={analyticsKey} />
    </footer>
  );
}
