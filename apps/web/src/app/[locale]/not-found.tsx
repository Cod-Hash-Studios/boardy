import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeadEnd } from "@/components/dead-end";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { getServerSession } from "@/lib/auth/session";

/** Receives no params, so it reads the request locale the proxy set. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return { title: t("notFoundTitle") };
}

export default async function LocaleNotFound() {
  // Names the account, which may be the wrong one of two. An outage of the session's says less.
  const [t, user] = await Promise.all([
    getTranslations("common"),
    getServerSession().catch(() => null),
  ]);
  return (
    <main>
      <DeadEnd
        title={t("notFoundTitle")}
        description={user ? t("notFoundSignedIn", { email: user.email }) : t("notFoundDescription")}
      >
        <Link href={user ? "/dashboard" : "/"} className={buttonVariants()}>
          {t("goHome")}
        </Link>
      </DeadEnd>
    </main>
  );
}
