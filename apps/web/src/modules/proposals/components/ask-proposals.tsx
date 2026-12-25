import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { CopyLink } from "@/components/copy-link";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Place } from "./places";

/** PRP-21: proposals are an agent's to write: the words to give yours, on this place or the page. */
export function AskProposals({ place, onClose }: { place: Place | null; onClose: () => void }) {
  const t = useTranslations("proposals.ask");
  const field = useId();
  const paths = new Map(
    place?.proposals.flatMap((one) => one.screens.map(({ id, path }) => [id, path] as const)),
  );
  const [words, setWords] = useState(() =>
    place
      ? t("words", {
          screens: place.screens
            .map(({ id, name }) => t("screen", { name, path: paths.get(id) ?? name }))
            .join(", "),
        })
      : t("wordsSelected"),
  );
  return (
    <ResponsiveDialog
      open
      onOpenChange={(next) => next || onClose()}
      title={t("title")}
      description={t("description")}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor={field}>{t("label")}</Label>
          <Textarea
            id={field}
            rows={5}
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
        </div>
        <CopyLink
          value={words}
          labels={{
            copy: t("copy"),
            copied: t("copied"),
            announced: t("announced"),
            refused: t("refused"),
          }}
        />
      </div>
    </ResponsiveDialog>
  );
}
