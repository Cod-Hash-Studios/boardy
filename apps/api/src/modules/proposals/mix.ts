import { applied, type Difference, survey, within } from "./apply";

/**
 * One screen of several proposals mixed (PRP-18): the page of one, the words of another, the mood of
 * a third, and one element taken alone. Pure: it answers a proposal's own parts, kept and shown as
 * any other's, and names what has no place in them.
 */

export interface MixParts {
  /** The whole file the layout brings, `null` for a few elements of the screen. */
  file: string | null;
  layout: Difference["layout"];
  content: Difference["content"];
  mood: Difference["mood"];
  /** The element taken alone: it goes over the layout's. */
  block: Difference["layout"][number] | null;
}

export interface Mixed extends Difference {
  file: string | null;
  html: string;
  /** The ids of the elements asked for that the mix has no place for. */
  lost: string[];
}

/** `block` put among the elements the layout replaces: over its own, in the one that holds it. */
function withBlock(
  ground: string,
  layout: Difference["layout"],
  block: Difference["layout"][number],
): { layout: Difference["layout"]; lost: string[] } {
  const { named } = survey(ground);
  const inside = (id: string, holder: string) => {
    const element = named.get(id);
    return element !== undefined && within(element, (one) => one === holder);
  };
  const covered = layout.filter(({ id }) => inside(id, block.id));
  const others = layout.filter((one) => one.id !== block.id && !covered.includes(one));
  const lost = covered.map(({ id }) => id);
  const holder = others.find(({ id }) => inside(block.id, id));
  if (!holder) return { layout: [...others, block], lost };
  // The element around it is replaced too: it is looked for in what takes that one's place.
  const put = applied(holder.html, { layout: [block], content: [], mood: {} });
  return {
    layout: others.map((one) => (one === holder ? { id: one.id, html: put.html } : one)),
    lost: [...lost, ...put.lost],
  };
}

export function mixed(ground: string, parts: MixParts): Mixed {
  const { block, mood } = parts;
  let { file, layout } = parts;
  const lost: string[] = [];
  if (block && file !== null) {
    const put = applied(file, { layout: [block], content: [], mood: {} });
    file = put.html;
    lost.push(...put.lost);
  } else if (block) {
    const put = withBlock(ground, layout, block);
    layout = put.layout;
    lost.push(...put.lost);
  }
  const shown = applied(file ?? ground, { layout, content: parts.content, mood });
  const held = <T extends { id: string }>(all: readonly T[]) =>
    all.filter(({ id }) => !shown.lost.includes(id));
  return {
    file,
    layout: held(layout),
    content: held(parts.content),
    mood,
    html: shown.html,
    lost: [...new Set([...lost, ...shown.lost])],
  };
}
