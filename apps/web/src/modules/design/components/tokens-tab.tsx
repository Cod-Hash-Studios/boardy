"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useChangeTokens, useDesignSurvey, useDesignTokens } from "@app/data/modules/design/hooks";
import type { DesignTokensDTO } from "@app/types/modules/design/dto";
import { TOKEN_KINDS } from "@app/types/modules/design/enums";
import type { TokensChangeInput } from "@app/types/modules/design/inputs";
import { isStyleValue } from "@app/types/modules/screens/inputs";
import { Plus, SwatchBook, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import type { KeepDesign } from "@/lib/design-change";
import { SHEET, type Token, underTheme } from "@/lib/tokens";
import { useKept } from "../use-undo";
import { DesignPreview } from "./design-preview";
import { KitOffer } from "./kit-offer";
import { NewTheme } from "./new-theme";
import { Changed, TokenGroup } from "./token-cells";
import { TokensImport } from "./tokens-import";

/** Values typed and not written yet, by theme; `""` for those every theme starts from. */
type Drafts = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The values every theme starts from, among the themes: no theme may be called so. */
const BASE = ":root";

const refused = (value: string) => !value.trim() || !isStyleValue(value);

/**
 * `variables.css` as the screens read it, a tab of the board's left panel: each token's value under
 * a theme, changed by who may, its effect shown on a screen, then written once (BRD-55, DSG-19).
 */
export function TokensTab({
  boardId,
  pageId,
  file,
  canEdit,
  keep,
  shown,
  open,
  onOpen,
  onStarted,
  onSurvey,
}: {
  boardId: string;
  /** The page open, where a kit's screens land. */
  pageId: string;
  /** The screen an effect is shown on, `null` while the page has none. */
  file: string | null;
  canEdit: boolean;
  /** The board's undo, where a change made here is kept. */
  keep: KeepDesign;
  /** Its panel shows it: hidden, it keeps what was typed and reads no screen. */
  shown: boolean;
  /** The token whose value is open, by its name: from here, or from where a screen uses it. */
  open: string | null;
  onOpen: (name: string | null) => void;
  /** A kit's screens are written, at these paths. */
  onStarted: (screens: readonly string[]) => void;
  onSurvey: () => void;
}) {
  const t = useTranslations("design.tokens");
  const query = useDesignTokens(boardId);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* What a query draws takes the panel's height, and the tokens alone scroll in it. */}
      <div className="flex min-h-0 flex-1 flex-col *:flex *:min-h-0 *:flex-1 *:flex-col *:gap-4">
        <QueryState
          query={query}
          skeleton="h-64 w-full"
          error={t("loadError")}
          empty={{
            when: ({ tokens }) => tokens.length === 0,
            icon: SwatchBook,
            title: t("empty.title"),
            description: t("empty.description"),
            action:
              canEdit && query.data?.editable ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <KitOffer boardId={boardId} pageId={pageId} onStarted={onStarted} />
                  <TokensImport boardId={boardId} sheet={query.data} keep={keep} />
                </div>
              ) : undefined,
          }}
        >
          {(data) => (
            <Themes
              boardId={boardId}
              file={shown ? file : null}
              data={data}
              canEdit={canEdit && data.editable}
              keep={keep}
              open={open}
              onOpen={onOpen}
            />
          )}
        </QueryState>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {shown ? <Outside boardId={boardId} onSurvey={onSurvey} /> : <Survey onOpen={onSurvey} />}
      </div>
    </div>
  );
}

/** How many values the screens write in full rather than by a token, and the way to them. */
function Outside({ boardId, onSurvey }: { boardId: string; onSurvey: () => void }) {
  const t = useTranslations("design.tokens");
  // A board too large to be read at once is counted by no one: its pages are, from the survey.
  const { data } = useDesignSurvey(boardId, null);
  if (!data) return <Survey onOpen={onSurvey} />;
  const { color, size, radius } = data.distinct;
  const count = color + size + radius;
  return (
    <>
      <p className="flex min-w-0 items-center gap-2 type-label">
        {count > 0 ? (
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning-text" />
        ) : null}
        {t("outside", { count })}
      </p>
      <Survey seen={count > 0} onOpen={onSurvey} />
    </>
  );
}

function Survey({ seen = false, onOpen }: { seen?: boolean; onOpen: () => void }) {
  const t = useTranslations("design.tokens");
  return (
    <Button variant="secondary" size="sm" onClick={onOpen}>
      {t(seen ? "see" : "survey")}
    </Button>
  );
}

function Themes({
  boardId,
  file,
  data,
  canEdit,
  keep,
  open,
  onOpen,
}: {
  boardId: string;
  file: string | null;
  data: DesignTokensDTO;
  canEdit: boolean;
  keep: KeepDesign;
  open: string | null;
  onOpen: (name: string | null) => void;
}) {
  const t = useTranslations("design.tokens");
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  // The sheet the values were typed over: someone else's since refuses them, once.
  const [over, setOver] = useState<string | null>(null);
  const { save, pending } = useSaved(boardId, keep, setOver);
  // Its adding undone, or gone from a sheet someone else wrote.
  const theme = chosen !== null && data.themes.includes(chosen) ? chosen : null;
  const held = underTheme(data.tokens, theme);
  const values = drafts[theme ?? ""] ?? {};
  const shown = held.map((token) => ({ ...token, value: values[token.name] ?? token.value }));
  const count = Object.keys(values).length;
  // A theme gone from the sheet takes what was typed for it.
  const typed = [null, ...data.themes].some(
    (one) => Object.keys(drafts[one ?? ""] ?? {}).length > 0,
  );
  const sha256 = typed ? (over ?? data.sha256) : data.sha256;

  const put = (next: Readonly<Record<string, string>>) => {
    setOver(sha256);
    setDrafts((all) => ({ ...all, [theme ?? ""]: next }));
  };
  const change = (name: string, value: string) => {
    const { [name]: _, ...others } = values;
    const same = held.find((token) => token.name === name)?.value === value;
    put(same ? others : { ...others, [name]: value });
  };
  /** Written, a value is no draft any more; one typed again meanwhile still is. */
  const settle = (written: Readonly<Record<string, string>>) =>
    setDrafts((all) => {
      const left = Object.entries(all[theme ?? ""] ?? {}).filter(
        ([name, value]) => written[name] !== value,
      );
      return { ...all, [theme ?? ""]: Object.fromEntries(left) };
    });

  return (
    <>
      <UnsavedChanges when={typed} />
      {data.themes.length > 0 || canEdit ? (
        <div className="flex shrink-0 items-center gap-2">
          {data.themes.length > 0 ? (
            <ToggleGroup
              type="single"
              variant="segment"
              aria-label={t("theme")}
              value={theme ?? BASE}
              onValueChange={(next) => next && setChosen(next === BASE ? null : next)}
              className="min-w-0 flex-1 overflow-x-auto"
            >
              {[null, ...data.themes].map((one) => {
                const name = one ?? t("base");
                const waits = Object.keys(drafts[one ?? ""] ?? {}).length > 0;
                return (
                  <ToggleGroupItem
                    key={one ?? BASE}
                    value={one ?? BASE}
                    aria-label={waits ? t("themeChanged", { theme: name }) : undefined}
                    className="max-w-full"
                  >
                    {waits ? <Changed /> : null}
                    <span className="truncate">{name}</span>
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          ) : (
            <span className="flex-1 type-label text-muted-foreground">{t("alone")}</span>
          )}
          {canEdit ? (
            <div className="flex shrink-0 items-center">
              <TokensImport
                quiet
                boardId={boardId}
                sheet={data}
                keep={keep}
                // Over another sheet than the values were typed on, they are still refused by it.
                onImported={(from, to) => from === sha256 && setOver(to)}
              />
              <Hint label={t("add.open")} side="bottom">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("add.open")}
                  aria-expanded={adding}
                  onClick={() => setAdding(!adding)}
                >
                  <Plus aria-hidden />
                </Button>
              </Hint>
            </div>
          ) : null}
        </div>
      ) : null}
      {adding && canEdit && sha256 ? (
        <NewTheme
          themes={data.themes}
          from={theme}
          pending={pending}
          onCancel={() => setAdding(false)}
          onAdd={async (name, from) => {
            if (!(await save({ sha256, theme: name, from, values: {} }))) return;
            setAdding(false);
            setChosen(name);
          }}
        />
      ) : null}
      <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-2">
        {TOKEN_KINDS.map((kind) => {
          const tokens = shown.filter((token) => token.kind === kind);
          return tokens.length > 0 ? (
            <TokenGroup
              key={kind}
              kind={kind}
              tokens={tokens}
              sheet={shown}
              changed={values}
              isWrong={refused}
              open={open}
              onOpen={onOpen}
              onChange={canEdit ? change : null}
            />
          ) : null;
        })}
      </div>
      {count > 0 && sha256 ? (
        <div className="flex shrink-0 flex-col gap-3">
          {file ? (
            <section
              aria-label={t("effect")}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached from the keyboard
              tabIndex={0}
              className="max-h-48 overflow-y-auto overscroll-contain rounded-surface outline-none focus-visible:focus-ring focus-visible:ring-ring"
            >
              <DesignPreview boardId={boardId} file={file} css={sheetOf(shown, values)} onTokens />
            </section>
          ) : null}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              disabled={Object.values(values).some(refused)}
              pending={pending}
              onClick={async () => {
                if (await save({ sha256, theme, values })) settle(values);
              }}
            >
              {t("save", { count })}
            </Button>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => put({})}>
              {t("drop")}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** What a theme changes and what was typed, over whatever block of the sheet a page is under. */
const sheetOf = (tokens: readonly Token[], values: Readonly<Record<string, string>>) =>
  `:root:root{${tokens
    .filter(({ name, themes }) => name in values || Object.keys(themes).length > 0)
    .filter(({ value }) => !refused(value))
    .map(({ name, value }) => `${name}:${value}`)
    .join(";")}}`;

/** One write of the sheet, said with the way back from it; `onSheet` told the one it left, `null` for another's. */
function useSaved(boardId: string, keep: KeepDesign, onSheet: (sha256: string | null) => void) {
  const t = useTranslations("design.tokens");
  const change = useChangeTokens(boardId);
  const say = useOutcome("design.tokens.errors");
  const { kept, pending } = useKept(keep);
  return {
    pending,
    save: async (input: TokensChangeInput): Promise<boolean> => {
      const made = await kept(SHEET, async () => {
        const written = await say(change.mutateAsync(input), {
          handled: (error) => {
            if (error instanceof ApiRequestError && error.code === "REVISION_CHANGED")
              onSheet(null);
            return false;
          },
        });
        return (
          written && { ...written.value, from: input.sha256, asked: { kind: "tokens", input } }
        );
      });
      if (made) onSheet(made.sha256);
      if (made?.undo)
        toast.success(t(input.from === undefined ? "saved" : "add.done"), {
          action: { label: t("undo"), onClick: made.undo },
        });
      return made !== null;
    },
  };
}
