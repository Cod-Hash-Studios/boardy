"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useImportTokens } from "@app/data/modules/design/hooks";
import type { DesignTokensDTO, TokensImportedDTO } from "@app/types/modules/design/dto";
import { TOKEN_SKIPS } from "@app/types/modules/design/enums";
import type { TokensImportInput } from "@app/types/modules/design/inputs";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { FileUp, Import } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useRef, useState } from "react";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Hint } from "@/components/ui/tooltip";
import { useErrorMessage } from "@/hooks/use-error-message";
import { useOutcome } from "@/hooks/use-outcome";
import type { KeepDesign } from "@/lib/design-change";
import { nameIn, SHEET, short, type Token, worthOf } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { useKept } from "../use-undo";
import { Colored, TokenChange } from "./token-change";

/** The version of the empty file an undo leaves where the project had no sheet. */
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

interface Place {
  boardId: string;
  /** What the project's sheet says now. */
  sheet: DesignTokensDTO;
  /** The board's undo, where an import is kept. */
  keep: KeepDesign;
  /** The sheet an import was made over, and as it left it. */
  onImported?: (over: string | null, sha256: string | null) => void;
}

/** A text of tokens, and the theme the values that name none are for. */
type TokenFile = Pick<TokensImportInput, "text" | "theme">;

/**
 * The way to bring tokens written elsewhere to the project (DSG-24), for who may change its sheet.
 * Shown where nothing is yet, it leaves with that emptiness, its dialog too: the outcome is a toast's.
 */
export function TokensImport({
  quiet = false,
  ...place
}: Place & {
  /** Its icon alone, in a row of others. */
  quiet?: boolean;
}) {
  const t = useTranslations("design.tokens.import");
  const [open, setOpen] = useState(false);
  return (
    <>
      {quiet ? (
        <Hint label={t("open")} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("open")}
            onClick={() => setOpen(true)}
          >
            <Import aria-hidden />
          </Button>
        </Hint>
      ) : (
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          {t("open")}
        </Button>
      )}
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t("title")}
        description={t("description")}
        wide
      >
        <Importing {...place} onDone={() => setOpen(false)} />
      </ResponsiveDialog>
    </>
  );
}

function Importing({ boardId, sheet, keep, onImported, onDone }: Place & { onDone: () => void }) {
  const t = useTranslations("design.tokens.import");
  const { mutateAsync, isPending: isSent } = useImportTokens(boardId);
  const say = useOutcome("design.tokens.import.errors");
  const wording = useErrorMessage("design.tokens.import.errors");
  const { kept, pending } = useKept(keep);
  const isPending = isSent || pending;
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState<{ file: TokenFile; plan: TokensImportedDTO } | null>(null);
  // Said in the dialog, which covers the page's own banner.
  const [failure, setFailure] = useState<string | null>(null);

  const send = async (input: TokensImportInput) => {
    const made = await say(mutateAsync(input), {
      handled: (error) => {
        setFailure(wording(error));
        // Written since it was shown: shown again, over the sheet as it is.
        if (error instanceof ApiRequestError && error.code === "REVISION_CHANGED")
          void show({ text: input.text, theme: input.theme });
        return true;
      },
    });
    return made?.value ?? null;
  };
  const show = async (file: TokenFile) => {
    const plan = await send(file);
    if (!plan) return;
    const { added, changed, ignored, same } = plan.counts;
    if (added + changed + ignored + same > 0) setShown({ file, plan });
    else setFailure(t("nothing"));
  };
  const read = (file: TokenFile) => {
    setFailure(null);
    return show(file);
  };
  const put = async (file: TokenFile, plan: TokensImportedDTO) => {
    setFailure(null);
    const input = { ...file, sha256: plan.sha256 };
    const made = await kept(SHEET, async () => {
      const written = await send(input);
      if (!written) return null;
      const from = plan.sha256 ?? EMPTY;
      const { id, sha256 } = written;
      return { id, from, sha256: sha256 ?? from, asked: { kind: "import", input } };
    });
    if (!made) return;
    onDone();
    onImported?.(plan.sha256, made.sha256);
    const { added, changed } = plan.counts;
    toast.success(
      t("done", { added, changed }),
      made.undo ? { action: { label: t("undo"), onClick: made.undo } } : undefined,
    );
  };

  const said = failure ? <Alert variant="destructive">{failure}</Alert> : null;
  if (!shown)
    return (
      <>
        {said}
        <Source
          typed={typed}
          onType={setTyped}
          pending={isPending}
          onRead={(text) => void read({ text, theme: null })}
          onLarge={() => setFailure(t("errors.FILE_TOO_LARGE"))}
        />
      </>
    );
  const { file, plan } = shown;
  const news = plan.counts.added + plan.counts.changed > 0;
  return (
    <>
      {said}
      <Themes
        themes={sheet.themes}
        theme={file.theme}
        onTheme={(theme) => void read({ ...file, theme })}
      />
      <Plan plan={plan} tokens={sheet.tokens} />
      <DialogFooter>
        <Button
          variant="ghost"
          disabled={isPending}
          onClick={() => {
            setFailure(null);
            setShown(null);
          }}
        >
          {t("back")}
        </Button>
        {news ? (
          <Button pending={isPending} onClick={() => void put(file, plan)}>
            {t("submit")}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

/** The text pasted, or a file chosen or dropped, which is read at once. */
function Source({
  typed,
  onType,
  pending,
  onRead,
  onLarge,
}: {
  typed: string;
  onType: (text: string) => void;
  pending: boolean;
  onRead: (text: string) => void;
  onLarge: () => void;
}) {
  const t = useTranslations("design.tokens.import");
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = async (file: Blob | undefined) => {
    if (!file) return;
    if (file.size > DESIGN_LIMITS.importBytes) onLarge();
    else onRead(await file.text());
  };
  return (
    <form
      aria-label={t("title")}
      className="flex flex-col gap-(--spacing-form)"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed.trim()) onRead(typed);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        void take(event.dataTransfer.files[0]);
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{t("paste")}</Label>
        <Textarea
          id={id}
          rows={10}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={typed}
          placeholder={t("example")}
          className={cn("min-h-48 max-h-96 type-code md:type-code", over && "bg-selected")}
          onChange={(event) => onType(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="secondary" disabled={pending} onClick={() => picker.current?.click()}>
          <FileUp aria-hidden />
          {t("choose")}
        </Button>
        <p className="min-w-0 flex-1 type-caption text-muted-foreground">{t("help")}</p>
        <Input
          ref={picker}
          type="file"
          accept=".css,.json,text/css,application/json"
          tabIndex={-1}
          aria-hidden
          className="hidden"
          onChange={(event) => {
            void take(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
      <Button type="submit" disabled={!typed.trim()} pending={pending} className="sm:self-end">
        {t("see")}
      </Button>
    </form>
  );
}

/** A theme a file is most often for, offered to a project that has none by that name. */
const DARK = "dark";

/** Where the values that name no theme go: a file per theme is what Figma exports. */
function Themes({
  themes,
  theme,
  onTheme,
}: {
  themes: readonly string[];
  theme: string | null;
  onTheme: (theme: string | null) => void;
}) {
  const t = useTranslations("design.tokens.import");
  const base = useTranslations("design.tokens")("base");
  const id = useId();
  const called = (one: string) => (themes.includes(one) ? one : t("newTheme", { theme: one }));
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("theme")}</Label>
      <Select<string> value={theme ?? ""} onValueChange={(next) => onTheme(next || null)}>
        <SelectTrigger id={id} className="w-full data-placeholder:text-foreground">
          <SelectValue>{theme === null ? base : called(theme)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">{base}</SelectItem>
          {[...new Set([...themes, DARK])].map((one) => (
            <SelectItem key={one} value={one}>
              {called(one)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** What an import would add, change and leave, each said by its name. */
function Plan({ plan, tokens }: { plan: TokensImportedDTO; tokens: readonly Token[] }) {
  const t = useTranslations("design.tokens.import");
  const { added, changed, ignored, counts } = plan;
  const known = [...added, ...tokens];
  /** The colour a value is, read through the names it gives: the app has variables of its own. */
  const colorOf = (value: string) => {
    const name = nameIn(value);
    const token = known.find((one) => one.name === name);
    const worth = name ? token && worthOf(token, known) : value;
    return worth?.includes("var(") ? undefined : worth;
  };
  const of = (kind: Token["kind"]) => (kind === "color" ? colorOf : () => undefined);
  const named = (name: string, theme: string | null) =>
    theme === null ? short(name) : t("inTheme", { name: short(name), theme });
  return (
    <section
      aria-label={t("plan")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached from the keyboard
      tabIndex={0}
      className="-mx-2 flex max-h-96 flex-col gap-6 overflow-y-auto overscroll-contain rounded-control px-2 outline-none focus-visible:focus-ring focus-visible:ring-ring"
    >
      {counts.added > 0 ? (
        <Group title={t("added", { count: counts.added })} more={counts.added - added.length}>
          {added.map(({ name, kind, value, themes }) => (
            <Line key={name} name={short(name)}>
              {[[null, value] as const, ...Object.entries(themes)].map(([theme, worth]) => (
                <span key={theme} className="type-code wrap-anywhere">
                  <Colored color={of(kind)(worth)}>{worth}</Colored>
                  {theme === null ? null : (
                    <span className="text-muted-foreground"> {t("under", { theme })}</span>
                  )}
                </span>
              ))}
            </Line>
          ))}
        </Group>
      ) : null}
      {counts.changed > 0 ? (
        <Group
          title={t("changed", { count: counts.changed })}
          more={counts.changed - changed.length}
        >
          {changed.map(({ name, kind, theme, before, after }) => (
            <Line key={`${name} ${theme}`} name={named(name, theme)}>
              <TokenChange before={before} after={after} colorOf={of(kind)} />
            </Line>
          ))}
        </Group>
      ) : null}
      {counts.ignored > 0 ? (
        <Group
          title={t("ignored", { count: counts.ignored })}
          more={counts.ignored - ignored.length}
        >
          {TOKEN_SKIPS.map((why) => {
            const left = ignored.filter((one) => one.why === why);
            return left.length > 0 ? (
              <Line key={why} name={t(`why.${why}`)}>
                <span className="type-code wrap-anywhere">
                  {left.map(({ name, theme }) => named(name, theme)).join(", ")}
                </span>
              </Line>
            ) : null;
          })}
        </Group>
      ) : null}
      {counts.same > 0 ? (
        <p className="type-body text-muted-foreground">{t("same", { count: counts.same })}</p>
      ) : null}
    </section>
  );
}

/** A name, and beside it what is said of it. */
function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <li className="grid items-baseline gap-x-4 sm:grid-cols-2">
      <span className="type-label wrap-anywhere">{name}</span>
      <span className="flex min-w-0 flex-col gap-1">{children}</span>
    </li>
  );
}

function Group({ title, more, children }: { title: string; more: number; children: ReactNode }) {
  const t = useTranslations("design.tokens.import");
  const heading = useId();
  return (
    <div className="flex flex-col gap-2">
      <h3 id={heading} className="type-body-strong">
        {title}
      </h3>
      <ul aria-labelledby={heading} className="flex flex-col gap-2">
        {children}
        {more > 0 ? (
          <li className="type-body text-muted-foreground">{t("more", { count: more })}</li>
        ) : null}
      </ul>
    </div>
  );
}
