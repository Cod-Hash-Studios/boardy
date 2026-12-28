import type { VersionDTO } from "@app/types/modules/versions/dto";
import { DAY } from "@app/utils/time";
import { useNow, useTranslations } from "next-intl";
import { useFormatter } from "@/hooks/use-formatter";

/** How a version is named in a sentence: its own name, or what made it. */
export function useVersionName() {
  const t = useTranslations("boards.board.versions.kinds");
  return (version: Pick<VersionDTO, "kind" | "name" | "agent">) =>
    version.kind === "named"
      ? (version.name ?? "")
      : version.kind === "pass"
        ? t("pass", { agent: version.agent ?? "" })
        : version.kind === "delivered" && version.name
          ? t("deliveredOf", { name: version.name })
          : t(version.kind);
}

/** The day a version was kept, in a word or two: today, yesterday, else its date. */
export function useVersionDay() {
  const t = useTranslations("boards.board.versions.days");
  const format = useFormatter();
  const now = useNow();
  const dayOf = (instant: Date) => format.dateTime(instant, { dateStyle: "short" });
  return (createdAt: string) => {
    const at = new Date(createdAt);
    const day = dayOf(at);
    if (day === dayOf(now)) return t("today");
    if (day === dayOf(new Date(now.getTime() - DAY))) return t("yesterday");
    return format.dateTime(at, { day: "numeric", month: "short" });
  };
}
