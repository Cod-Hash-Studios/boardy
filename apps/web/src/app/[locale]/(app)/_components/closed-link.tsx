import type { TargetKind } from "@app/types/modules/access/enums";
import { getTranslations } from "next-intl/server";
import { DeadEnd } from "@/components/dead-end";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { getServerSession } from "@/lib/auth/session";

/**
 * A link to a project or a board that does not exist, or that this account may not open: the two read
 * alike, so the page tells no one what exists elsewhere. It names the account, which may be the wrong
 * one of two, and leads to the person's own boards.
 */
export async function ClosedLink({ kind, shell }: { kind: TargetKind; shell?: boolean }) {
  const [t, user] = await Promise.all([getTranslations("common.closedLink"), getServerSession()]);
  return (
    <DeadEnd title={t(kind)} description={t("account", { email: user?.email ?? "" })} shell={shell}>
      <Link href="/dashboard" className={buttonVariants()}>
        {t("boards")}
      </Link>
    </DeadEnd>
  );
}
