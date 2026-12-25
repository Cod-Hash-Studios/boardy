import { BASE_STATE, SCREEN_STATE_PATTERN } from "@app/types/modules/screens/channel";

/**
 * A screen's states (PRO-23): an empty list, an error, a menu open, held in the screen's own file and
 * seen nowhere on the board. An element says the ones it shows in (`data-cb-when="empty error"`), and
 * the page as it is laid is `base`. Which one is on is an attribute of the page, `data-cb-state`, its
 * own styles may read too.
 */
const WHEN = /\bdata-cb-when\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/** The states a file's elements name, in their order, the base left out. */
export function statesIn(content: string): string[] {
  if (!/data-cb-when/i.test(content)) return [];
  const named = [...content.matchAll(WHEN)].flatMap(([, a, b]) => (a ?? b ?? "").split(/\s+/));
  return [...new Set(named)].filter(
    (name) => name !== BASE_STATE && SCREEN_STATE_PATTERN.test(name),
  );
}

/** What hides the elements of every state but one: `page-script.ts` writes it again as the state changes. */
const ruleOf = (state: string) =>
  `[data-cb-when]:not([data-cb-when~="${state}"]){display:none!important}`;

/**
 * A page in one of its states, its base unless one it holds is asked for. One with none is left as
 * its file says. On the page before any of it is painted, so no element blinks.
 */
export function inState(html: string, asked: string | null = null): string {
  if (!/data-cb-when/i.test(html)) return html;
  const state = asked !== null && statesIn(html).includes(asked) ? asked : null;
  const style = `<style data-boardy="when">${ruleOf(state ?? BASE_STATE)}</style>`;
  // The first head's end alone, found once: a pattern reading up to it (`<head[^>]*>`) reads the
  // rest of the file again at each head left open, minutes of a process everyone shares.
  const opened = html.search(/<head\b/i);
  const end = opened === -1 ? 0 : html.indexOf(">", opened) + 1;
  const styled =
    end > 0
      ? `${html.slice(0, end)}${style}${html.slice(end)}`
      : html.replace(/^(?:\s*<!doctype[^>]*>)?/i, (doctype) => `${doctype}${style}`);
  return state === null
    ? styled
    : styled.replace(/<html\b/i, (tag) => `${tag} data-cb-state="${state}"`);
}
