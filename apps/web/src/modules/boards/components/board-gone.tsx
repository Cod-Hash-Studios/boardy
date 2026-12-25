import { isBoardGone } from "@app/data/modules/boards/hooks";
import { Archive } from "lucide-react";
import { useTranslations } from "next-intl";
import { NothingToShow } from "@/components/query-state";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/** A board archived or closed to them while they had it open: nothing they draw would be kept. */
export const boardGone = { when: isBoardGone, shown: <BoardGone /> };

function BoardGone() {
  const t = useTranslations("boards.board.gone");
  return (
    <div role="alert" className="fixed inset-0 grid place-items-center bg-backdrop">
      <NothingToShow
        icon={Archive}
        title={t("title")}
        description={t("description")}
        action={
          <Link href="/dashboard" className={buttonVariants()}>
            {t("boards")}
          </Link>
        }
      />
    </div>
  );
}
