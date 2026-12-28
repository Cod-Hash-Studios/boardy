"use client";

import { useLibrary } from "@app/data/modules/library/hooks";
import {
  LOCAL_RUN_LIMITS,
  type LocalAgentId,
  type LocalTool,
} from "@app/types/modules/agents/local";
import { BOARD_FILE_MEDIA_TYPES } from "@app/types/modules/screens/enums";
import { folded } from "@app/utils/folded";
import { Image as ImageIcon, Link2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/ui/tooltip";
import { hashColor } from "@/lib/format";
import { bridgeOf } from "@/lib/local-agents";
import { addressOf, siteOf } from "./ask-given";
import "./library.css";

/** Between the panel and the field it stands over. */
const ABOVE = 16;

/** The tools the person gave this agent, read as the panel opens; `null` while they are. */
function useTools(agent: LocalAgentId, isOpen: boolean): readonly LocalTool[] | null {
  const [read, setRead] = useState<{ agent: LocalAgentId; tools: readonly LocalTool[] }>();
  const isRead = read?.agent === agent;
  useEffect(() => {
    if (!isOpen || isRead) return;
    let left = false;
    const asked = bridgeOf()?.tools?.(agent) ?? Promise.resolve([]);
    void asked
      .catch(() => [])
      .then((tools) => {
        if (!left) setRead({ agent, tools });
      });
    return () => {
      left = true;
    };
  }, [agent, isOpen, isRead]);
  return isRead ? read.tools : null;
}

/**
 * What goes with the sentence (ASK-01): a reference, an image, an address, and the tools the person
 * gave their own agent, each off until it is turned on here (ASK-02, ASK-03).
 */
export function AskPlus({
  agent,
  agentName,
  about,
  isFull,
  turnedOn,
  onTool,
  onReference,
  onImages,
  onLink,
}: {
  agent: LocalAgentId;
  agentName: string;
  /** What the board says of itself: the references shown on their tile are the nearest to it. */
  about: string;
  /** Nothing more goes with this sentence. */
  isFull: boolean;
  turnedOn: readonly string[];
  onTool: (name: string) => void;
  onReference: () => void;
  onImages: (files: File[]) => void;
  onLink: (url: string) => void;
}) {
  const t = useTranslations("boards.board.ask.plus");
  const [isOpen, setOpen] = useState(false);
  const [offset, setOffset] = useState(ABOVE);
  const [typed, setTyped] = useState("");
  const [isLinking, setLinking] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLFormElement>(null);
  const tools = useTools(agent, isOpen);
  const near = useLibrary({ words: about }, isOpen).data ?? [];

  const change = (open: boolean) => {
    setOpen(open);
    if (!open) return;
    setTyped("");
    setLinking(false);
    // Over the whole field, however many lines its words take.
    const field = chooser.current?.closest(".board-ask");
    const plus = field?.querySelector(".ask-add");
    if (field && plus)
      setOffset(plus.getBoundingClientRect().top - field.getBoundingClientRect().top + ABOVE);
  };
  const address = addressOf(typed);
  const link = () => {
    if (!address || isFull) return;
    onLink(address);
    change(false);
  };
  const answers = (label: string) => folded(label).includes(folded(typed.trim()));
  const field = () => search.current?.querySelector("input");

  const things: { id: "reference" | "image" | "link"; art: ReactNode; run: () => void }[] = [
    {
      id: "reference",
      art: (
        <span className="plus-pile">
          {near.slice(0, 3).map(({ id, pictures }) => (
            <span key={id} style={{ backgroundImage: `url(${JSON.stringify(pictures.small)})` }} />
          ))}
        </span>
      ),
      run: () => {
        change(false);
        onReference();
      },
    },
    { id: "image", art: <ImageIcon aria-hidden />, run: () => chooser.current?.click() },
    {
      id: "link",
      art: <Link2 aria-hidden />,
      run: () => {
        setLinking(true);
        field()?.focus();
      },
    },
  ];
  const shown = address ? [] : things.filter(({ id }) => answers(t(id)));
  const own = address ? [] : (tools ?? []).filter(({ name }) => answers(name));

  return (
    <>
      <Popover open={isOpen} onOpenChange={change}>
        <Hint label={t("open")}>
          <PopoverTrigger
            render={<Button size="icon" variant="ghost" className="pocket-add ask-add" />}
          >
            <Plus aria-hidden />
          </PopoverTrigger>
        </Hint>
        <PopoverContent
          side="top"
          align="start"
          alignOffset={-16}
          sideOffset={offset}
          initialFocus={() => field() ?? true}
          aria-label={t("open")}
          className="plus w-118 max-w-(--available-width) gap-4 rounded-window p-4"
        >
          <form
            ref={search}
            onSubmit={(event) => {
              event.preventDefault();
              link();
            }}
          >
            <SearchField
              label={t("search")}
              placeholder={t(isLinking ? "address" : "search")}
              className="library-search"
              value={typed}
              onSearch={setTyped}
            />
          </form>
          {address ? (
            <Button
              variant="secondary"
              className="justify-start rounded-full"
              disabled={isFull}
              onClick={link}
            >
              <Link2 aria-hidden />
              <span className="min-w-0 truncate">{t("addLink", { site: siteOf(address) })}</span>
            </Button>
          ) : null}
          {shown.length > 0 ? (
            <ul className="plus-tiles">
              {shown.map(({ id, art, run }) => (
                <Tile key={id} name={t(id)} disabled={isFull} onPress={run}>
                  {art}
                </Tile>
              ))}
            </ul>
          ) : null}
          {tools === null && !address ? (
            <ul className="plus-tiles">
              {[0, 1, 2, 3].map((place) => (
                <li key={place} className="plus-tile">
                  <Skeleton decorative className="plus-art" />
                </li>
              ))}
            </ul>
          ) : null}
          {own.length > 0 ? (
            <section aria-label={t("tools")} className="flex flex-col gap-3">
              <h3 className="px-2 type-label text-muted-foreground">{t("tools")}</h3>
              <ul className="plus-tiles">
                {own.map(({ name, state }) => {
                  const isOn = turnedOn.includes(name);
                  const isOut = state === "signed-out";
                  return (
                    <Tile
                      key={name}
                      name={name}
                      isOn={isOn}
                      disabled={isOut || (!isOn && turnedOn.length >= LOCAL_RUN_LIMITS.tools)}
                      note={isOut ? t("signedOut", { agent: agentName }) : undefined}
                      onPress={() => onTool(name)}
                    >
                      <span
                        className="plus-letter"
                        data-letter={name.charAt(0).toLocaleUpperCase()}
                        style={{ background: hashColor(name) }}
                      />
                    </Tile>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </PopoverContent>
      </Popover>
      <Input
        ref={chooser}
        type="file"
        accept={BOARD_FILE_MEDIA_TYPES.join(",")}
        multiple
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          change(false);
          if (files.length > 0) onImages(files);
        }}
      />
    </>
  );
}

/** One thing to add, or one tool to turn on: a picture of it, and its name. */
function Tile({
  name,
  isOn,
  disabled = false,
  note,
  onPress,
  children,
}: {
  name: string;
  /** Only for what is turned on and off. */
  isOn?: boolean;
  disabled?: boolean;
  /** Why it cannot be, under the pointer. */
  note?: string | undefined;
  onPress: () => void;
  children: ReactNode;
}) {
  const button = (
    <button
      type="button"
      aria-label={note ? `${name}. ${note}` : name}
      aria-pressed={isOn}
      aria-disabled={disabled || undefined}
      className="plus-tile focus-visible:focus-ring focus-visible:ring-ring"
      onClick={() => {
        if (!disabled) onPress();
      }}
    >
      <span className="plus-art">{children}</span>
      <span className="plus-name">{name}</span>
    </button>
  );
  return <li>{note ? <Hint label={`${name}. ${note}`}>{button}</Hint> : button}</li>;
}
