/** What a page that called the desktop app knows of it: its tab was left, or the app surely has the page. */
export type AppOpening = "away" | "opened";

/** The part of a tab this reads, a test's in place of the browser's. */
export interface OpeningTab {
  window: Pick<Window, "addEventListener" | "setTimeout" | "clearTimeout">;
  document: Pick<Document, "addEventListener" | "hasFocus" | "visibilityState">;
  now: () => number;
}

/** The browser asks "Open the app?" over the page, which loses the focus to the question alone. */
const ANSWERED_MS = 1000;
/** Left this long, the tab has been left for something. */
const AWAY_MS = 2000;
/** Hidden with the focus lost at once, the tab was changed for another; covered by the app, it is hidden after. */
const COVERED_MS = 100;

/**
 * Tells what becomes of a tab that called the app. No browser says whether an app opened, and its own
 * question takes the focus as the app does: `opened` is told only once the question was answered and
 * the focus left again at once, or the app came over the whole window. Returns how to stop.
 */
export function watchOpening(
  tell: (state: AppOpening) => void,
  tab: OpeningTab = { window, document, now: () => performance.now() },
): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  let leftAt: number | null = null;
  let backAt: number | null = null;
  let timer: number | undefined;
  const settle = (state: AppOpening, ms: number) => {
    tab.window.clearTimeout(timer);
    timer = tab.window.setTimeout(() => {
      tell(state);
      if (state === "opened") stop();
    }, ms);
  };
  const stop = () => {
    abort.abort();
    tab.window.clearTimeout(timer);
  };
  tab.window.addEventListener(
    "blur",
    () => {
      // Lost to a frame of the page's own, it is still the tab's.
      if (tab.document.hasFocus()) return;
      leftAt = tab.now();
      const isAnswered = backAt !== null && leftAt - backAt < ANSWERED_MS;
      settle(isAnswered ? "opened" : "away", isAnswered ? ANSWERED_MS : AWAY_MS);
    },
    { signal },
  );
  tab.window.addEventListener(
    "focus",
    () => {
      if (leftAt === null) return;
      backAt = tab.now();
      leftAt = null;
      tab.window.clearTimeout(timer);
    },
    { signal },
  );
  tab.document.addEventListener(
    "visibilitychange",
    () => {
      const isCovered = tab.document.visibilityState === "hidden" && leftAt !== null;
      if (isCovered && tab.now() - (leftAt ?? 0) >= COVERED_MS) settle("opened", 0);
    },
    { signal },
  );
  return stop;
}
