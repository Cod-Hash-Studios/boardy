"use client";

import { BOARD_FILE_MEDIA_TYPES } from "@app/types/modules/screens/enums";
import { type StartReference, startReferenceSchema } from "@app/types/modules/start/dto";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useFailure } from "@/components/page-banner";
import type { LibraryPicture, Picked } from "@/components/references/picture";
import { ReferenceField } from "@/components/references/reference-field";
import { ReferenceWall } from "@/components/references/reference-wall";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AddressForm } from "./address-form";
import { isImage, useGiven } from "./use-given";

const isPage = (url: string) =>
  startReferenceSchema.safeParse({ kind: "link", id: crypto.randomUUID(), url }).success;

/**
 * What the person likes (STA-05 to STA-08): the wall, an address, an image of their own. Each is
 * attached to their words, which stay as they wrote them, at the window's foot, and go on as sent.
 */
export function ReferencesStep({
  words,
  onWords,
  onWordsLeft,
  references,
  picked,
  onReferences,
  onImages,
  library,
  marks,
  busy,
  onNext,
}: {
  words: string;
  onWords: (words: string) => void;
  onWordsLeft: () => void;
  references: readonly StartReference[];
  picked: readonly Picked[];
  onReferences: (references: StartReference[]) => void;
  /** Files of the person's, already known to be images a board takes. */
  onImages: (files: File[]) => void;
  library: readonly LibraryPicture[];
  marks: ReactNode;
  busy: boolean;
  onNext: () => void;
}) {
  const t = useTranslations("start.references");
  const failed = useFailure();
  const [linking, setLinking] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const room = START_LIMITS.references - references.length;

  const chosen = new Set(
    references.flatMap((one) => (one.kind === "library" ? [one.picture] : [])),
  );

  function take(files: File[]) {
    const images = files.filter(isImage);
    if (images.length < files.length) failed(t("notImage"));
    if (images.length > room) failed(t("full", { most: START_LIMITS.references }));
    const taken = images.slice(0, Math.max(0, room));
    if (taken.length > 0) onImages(taken);
  }

  function link(address: string) {
    if (!isPage(address)) return;
    if (references.some((one) => one.kind === "link" && one.url === address)) return;
    if (room <= 0) return failed(t("full", { most: START_LIMITS.references }));
    onReferences([...references, { kind: "link", id: crypto.randomUUID(), url: address }]);
  }

  const over = useGiven({ onFiles: take, onAddress: link, enabled: true });

  /** Whole, with nothing to say of it: what serves in it is the agent's to see. */
  function press({ id, keep }: LibraryPicture) {
    if (chosen.has(id))
      return onReferences(references.filter((one) => one.kind !== "library" || one.picture !== id));
    if (room <= 0) return failed(t("full", { most: START_LIMITS.references }));
    onReferences([
      ...references,
      {
        kind: "library",
        id: crypto.randomUUID(),
        picture: id,
        keep: keep.slice(0, START_LIMITS.keep).map((one) => one.id),
      },
    ]);
  }

  return (
    <>
      <div className="flex flex-1 flex-col">
        <div className="like-head panel-surface">
          <h1 className="like-title outline-none" tabIndex={-1}>
            {t("title")}
          </h1>
          <div className="ms-auto flex flex-none items-center gap-1">
            {references.length === 0 && (
              <button
                type="button"
                className="scene-quiet rounded-full px-3 focus-visible:focus-ring focus-visible:ring-ring"
                onClick={onNext}
              >
                {t("skip")}
              </button>
            )}
            <Popover open={linking} onOpenChange={setLinking}>
              <Hint label={t("pasteLink")}>
                <PopoverTrigger
                  className={cn(buttonVariants({ variant: "secondary" }), "scene-pill")}
                >
                  <Link2 aria-hidden="true" />
                  <span className="max-sm:sr-only">{t("pasteLink")}</span>
                </PopoverTrigger>
              </Hint>
              <PopoverContent align="end" sideOffset={12} className="scene w-80 p-4">
                <AddressForm
                  label={t("link")}
                  placeholder={t("linkPlaceholder")}
                  refused={t("linkRefused")}
                  accepts={isPage}
                  submit={t("linkAdd")}
                  onAddress={(address) => {
                    setLinking(false);
                    link(address);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>
        {library.length > 0 ? (
          <div className="like-wall">
            <ReferenceWall label={t("wall")} pictures={library} chosen={chosen} onPress={press} />
          </div>
        ) : (
          <p className="like-empty scene-said">{t("noWall")}</p>
        )}
        <div className="like-field">
          <ReferenceField
            words={words}
            onWords={onWords}
            onWordsLeft={onWordsLeft}
            label={t("words")}
            picked={picked}
            onRemove={(id) => onReferences(references.filter((one) => one.id !== id))}
            marks={marks}
            onAdd={() => chooser.current?.click()}
            send={t("next")}
            onSend={onNext}
            ready={words.trim().length >= START_LIMITS.wordsMin}
            pending={busy}
          />
        </div>
        <Input
          ref={chooser}
          type="file"
          accept={BOARD_FILE_MEDIA_TYPES.join(",")}
          multiple
          tabIndex={-1}
          className="hidden"
          aria-label={t("ownImage")}
          onChange={(event) => {
            take([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      {over && <p className="like-drop scene-title">{t("drop")}</p>}
    </>
  );
}
