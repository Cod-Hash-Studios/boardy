"use client";

import { useDesignPreview } from "@app/data/modules/design/hooks";
import type { DesignPreviewDTO } from "@app/types/modules/design/dto";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { QueryState } from "@/components/query-state";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useRoom } from "@/hooks/use-room";
import { cn } from "@/lib/utils";

/**
 * A screen as it would look with `css` laid over it, nothing written (DSG-20): its page in the
 * screens' shell, sandboxed as on the board, drawn at its size and scaled to the room it has.
 */
export function DesignPreview({
  boardId,
  file,
  css,
  onTokens = false,
}: {
  boardId: string;
  file: string;
  css: string;
  /** The effect is the sheet's alone: said when the screen does not read it. */
  onTokens?: boolean;
}) {
  const t = useTranslations("design.preview");
  const query = useDesignPreview(boardId, file);
  // A colour dragged through its picker lays one page, not one a frame.
  const settled = useDebouncedValue(css);
  return (
    <QueryState query={query} skeleton="aspect-4/3 w-full" error={t("loadError")}>
      {(page) => (
        <div className="flex flex-col gap-2">
          <Effects page={page} css={settled} title={t("title", { file })} />
          {onTokens && !page.sheet ? (
            <p className="type-caption text-muted-foreground">{t("noSheet")}</p>
          ) : null}
        </div>
      )}
    </QueryState>
  );
}

/** One effect on the page: another, or the page written since, is laid in a frame of its own. */
interface Effect {
  key: string;
  css: string;
  page: DesignPreviewDTO;
}

/** The effect asked for, over the last one drawn, which stays until this one is. */
function Effects({ page, css, title }: { page: DesignPreviewDTO; css: string; title: string }) {
  const { w, h } = page;
  const [holder, room] = useRoom();
  const scale = (room?.w ?? 0) / w;
  const [drawn, setDrawn] = useState<Effect | null>(null);
  const asked: Effect = { key: `${css} ${page.document}`, css, page };
  const effects = drawn && drawn.key !== asked.key ? [drawn, asked] : [asked];
  return (
    <div
      ref={holder}
      inert
      className="relative mx-auto w-full overflow-hidden rounded-surface bg-muted"
      // Drawn smaller to fit, never larger than it is.
      style={{ aspectRatio: `${w} / ${h}`, maxWidth: w }}
    >
      {effects.map((effect) => (
        <Frame
          key={effect.key}
          effect={effect}
          title={title}
          scale={scale}
          shown={effect.key === drawn?.key}
          onDrawn={() => setDrawn(effect)}
        />
      ))}
    </div>
  );
}

/** A page that never says it is there is shown all the same, past that. */
const LONGEST_MS = 2000;

function Frame({
  effect: { css, page },
  title,
  scale,
  shown,
  onDrawn,
}: {
  effect: Effect;
  title: string;
  scale: number;
  shown: boolean;
  onDrawn: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const drawn = useEffectEvent(onDrawn);
  useEffect(() => {
    // Answered once: a page may post the shell's message itself, as often as it likes.
    let laid: ReturnType<typeof setTimeout> | undefined;
    const listener = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || event.source !== own) return;
      if (laid !== undefined) {
        if (event.data?.type !== "boardy:ready") return;
        clearTimeout(laid);
        window.removeEventListener("message", listener);
        return drawn();
      }
      if (event.data?.type !== "boardy:shell") return;
      laid = setTimeout(drawn, LONGEST_MS);
      const style = `<style>${css.replaceAll("</", "<\\/")}</style>`;
      const document = new TextEncoder().encode(page.document + style).buffer;
      own.postMessage({ type: "boardy:package", document, files: [], base: page.base }, "*", [
        document,
      ]);
    };
    window.addEventListener("message", listener);
    return () => {
      clearTimeout(laid);
      window.removeEventListener("message", listener);
    };
  }, [page, css]);
  return (
    <iframe
      ref={frame}
      src={page.shell}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className={cn("absolute top-0 left-0 block border-0 bg-card", !shown && "opacity-0")}
      style={{
        width: page.w,
        height: page.h,
        transform: `scale(${scale})`,
        transformOrigin: "0 0",
      }}
    />
  );
}
