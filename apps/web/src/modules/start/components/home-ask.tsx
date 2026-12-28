"use client";

import { useBeginAgain, usePlaceImages, useUpdateStart } from "@app/data/modules/start/hooks";
import { BOARD_FILE_MEDIA_TYPES } from "@app/types/modules/screens/enums";
import type { StartDTO, StartReference } from "@app/types/modules/start/dto";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { Image as ImageIcon, Images, Link2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { HomeLine } from "@/components/home-line";
import { useFailure } from "@/components/page-banner";
import type { LibraryPicture, Picked } from "@/components/references/picture";
import { ReferenceField } from "@/components/references/reference-field";
import { Shelf } from "@/components/references/shelf";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname, Link } from "@/i18n/navigation";
import { fly } from "@/lib/glide";
import { fromLibrary, type HomeReference, useHomeDraft } from "@/stores/home-draft";
import { isPage, sizeOf } from "../lib/taken";
import { siteOf } from "../lib/words";
import { AddressForm } from "./address-form";
import { isImage, useGiven } from "./use-given";
import "./home-ask.css";

/** As the field shows it. */
function pickedOf(one: HomeReference): Picked {
  if (one.kind === "link") return { kind: "link", id: one.id, title: siteOf(one.url) };
  const { title, src, width, height } =
    one.kind === "library"
      ? { ...one.picture, src: one.picture.small }
      : { ...one, title: one.file.name };
  return { kind: "picture", id: one.id, title, src, width, height };
}

/** As the start keeps it. */
function referenceOf(one: HomeReference): StartReference {
  const { id } = one;
  if (one.kind === "link") return { kind: "link", id, url: one.url };
  if (one.kind === "image")
    return { kind: "image", id, name: one.file.name.slice(0, START_LIMITS.fileName) };
  const { id: picture, keep } = one.picture;
  return {
    kind: "library",
    id,
    picture,
    keep: keep.slice(0, START_LIMITS.keep).map((kept) => kept.id),
  };
}

/**
 * The home (STA-28 to STA-30): the start's one field, for who has an organization already, with what
 * goes with the words attached before anything is made. Sent, a project and its board are made of
 * them, then the start opens on them. A picture of the shelf flies to the field as it is pressed.
 */
export function HomeAsk({
  marks,
  shelf,
  children,
  load = (path) => window.location.assign(path),
}: {
  marks: ReactNode;
  /** A few pictures of the library, at hand under the field; none on a server without one. */
  shelf: readonly LibraryPicture[];
  /** What stands between the field and the shelf. */
  children?: ReactNode;
  /** Loads the start as a whole document: a test records it instead. */
  load?: (path: string) => void;
}) {
  const t = useTranslations("start.home");
  const arrival = useTranslations("start.arrival");
  const taking = useTranslations("start.references");
  const locale = useAppLocale();
  const failed = useFailure();
  const say = useOutcome("start.errors");
  const begin = useBeginAgain();
  const place = usePlaceImages();
  const update = useUpdateStart();
  const { words, references, write, attach, detach } = useHomeDraft();
  /** Begun, but what goes with it did not follow: sent again, it goes on with the same board. */
  const [begun, setBegun] = useState<StartDTO | null>(null);
  const [isSending, setSending] = useState(false);
  const page = useRef<HTMLDivElement>(null);

  const add = (one: HomeReference): boolean => {
    const isIn = attach(one);
    if (!isIn) failed(taking("full", { most: START_LIMITS.references }));
    return isIn;
  };
  const link = (address: string) => {
    if (isPage(address)) add({ kind: "link", id: crypto.randomUUID(), url: address });
  };
  async function take(files: File[]) {
    const images = files.filter(isImage);
    if (images.length < files.length) failed(taking("notImage"));
    for (const file of images) {
      const size = await sizeOf(file);
      if (!size) failed(taking("notImage"));
      else if (
        !add({
          kind: "image",
          id: crypto.randomUUID(),
          file,
          src: URL.createObjectURL(file),
          ...size,
        })
      )
        return;
    }
  }
  const over = useGiven({ onFiles: take, onAddress: link, enabled: !isSending });

  function press(picture: LibraryPicture, drawn: HTMLImageElement | null) {
    const held = references.find((one) => one.kind === "library" && one.picture.id === picture.id);
    if (held) return detach(held.id);
    const one = fromLibrary(picture);
    fly(
      drawn,
      () => add(one),
      () => page.current?.querySelector(`[data-attached="${one.id}"] .attached-shown`),
    );
  }

  /** The board first, then the images it must hold, then what the start remembers of them all. */
  async function make(): Promise<boolean> {
    const said = words.trim();
    const start = begun ?? (await say(begin.mutateAsync({ words: said })))?.value;
    if (!start) return false;
    setBegun(start);
    const images = references.flatMap((one) =>
      one.kind === "image"
        ? [{ id: one.id, width: one.width, height: one.height, file: async () => one.file }]
        : [],
    );
    const of = { boardId: start.board.id, organization: start.organizationId };
    if (images.length > 0 && !(await say(place.mutateAsync({ ...of, pictures: images }))))
      return false;
    if (references.length === 0 && said === start.words) return true;
    return !!(await say(
      update.mutateAsync({ words: said, references: references.map(referenceOf) }),
    ));
  }

  async function send() {
    setSending(true);
    if (await make()) load(getPathname({ href: "/start", locale }));
    else setSending(false);
  }

  const chosen = new Set(
    references.flatMap((one) => (one.kind === "library" ? [one.picture.id] : [])),
  );
  return (
    <div ref={page} className="home-page">
      <section className="home-ask">
        <h1 className="home-question">{arrival("title")}</h1>
        <ReferenceField
          words={words}
          onWords={write}
          label={arrival("title")}
          placeholder={arrival("placeholder")}
          picked={references.map(pickedOf)}
          onRemove={detach}
          add={<Add onFiles={take} onAddress={link} />}
          marks={marks}
          send={arrival("send")}
          onSend={send}
          ready={words.trim().length >= START_LIMITS.wordsMin}
          pending={isSending}
        />
      </section>
      {children}
      {shelf.length > 0 && (
        <section aria-labelledby="home-shelf">
          <HomeLine id="home-shelf" title={t("shelf")} all={t("shelfAll")} href="/library" />
          <Shelf pictures={shelf} chosen={chosen} onPress={press} />
        </section>
      )}
      {over && <p className="home-drop">{taking("drop")}</p>}
    </div>
  );
}

/** The plus: an image of the person's, an address, or the library. */
function Add({
  onFiles,
  onAddress,
}: {
  onFiles: (files: File[]) => void;
  onAddress: (address: string) => void;
}) {
  const t = useTranslations("start.home");
  const taking = useTranslations("start.references");
  const [isLinking, setLinking] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  return (
    <>
      <DropdownMenu>
        <Hint label={t("add")}>
          <DropdownMenuTrigger
            render={<Button size="icon" variant="ghost" className="pocket-add" />}
          >
            <Plus aria-hidden />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent className="w-56">
          <DropdownMenuItem render={<Link href="/library" />}>
            <Images aria-hidden />
            {t("fromLibrary")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => chooser.current?.click()}>
            <ImageIcon aria-hidden />
            {t("image")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setLinking(true)}>
            <Link2 aria-hidden />
            {t("link")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ResponsiveDialog open={isLinking} onOpenChange={setLinking} title={t("link")}>
        <AddressForm
          label={taking("link")}
          placeholder={taking("linkPlaceholder")}
          refused={taking("linkRefused")}
          accepts={isPage}
          submit={taking("linkAdd")}
          onAddress={(address) => {
            setLinking(false);
            onAddress(address);
          }}
        />
      </ResponsiveDialog>
      <Input
        ref={chooser}
        type="file"
        accept={BOARD_FILE_MEDIA_TYPES.join(",")}
        multiple
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </>
  );
}
