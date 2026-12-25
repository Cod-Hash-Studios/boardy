import type { DesignCheckDTO } from "@app/types/modules/design/dto";
import { tagsOf } from "../screens";
import { declarationsOf } from "./css";

/** What a part's element is known by where someone draws it again. */
export interface Look {
  /** `parts/bouton.html` */
  path: string;
  classes: readonly string[];
}

/** Beside a part's element, never it. */
const ASIDE = new Set(["style", "script", "link", "meta"]);
/** So many classes together say one thing alone; fewer may be anyone's (`flex`). */
const TELLING = 3;

const classesOf = (tag: ReturnType<typeof tagsOf>[number]) =>
  (tag.attributes.find((one) => one.name === "class")?.value ?? "").split(/\s+/).filter(Boolean);

/**
 * The parts one would know again: by the classes of their first element, when their own file styles
 * one of them, or when they are enough to say it.
 */
export function looksOf(files: ReadonlyMap<string, string>): Look[] {
  return [...files].flatMap(([path, html]) => {
    if (!path.startsWith("parts/")) return [];
    const element = tagsOf(html).find((tag) => !ASIDE.has(tag.name));
    const classes = element ? classesOf(element) : [];
    // Each rule once: its declarations all name it whole.
    const rules = new Set(declarationsOf(html).flatMap(({ within }) => within));
    const styled = new Set(
      [...rules].flatMap((rule) => [...rule.matchAll(/\.([\w-]+)/g)].map(([, name]) => name)),
    );
    return classes.length >= TELLING || classes.some((name) => styled.has(name))
      ? [{ path, classes }]
      : [];
  });
}

/** The part whose look some classes hold, the most telling first. */
export function lookedLike(classes: readonly string[], looks: readonly Look[]): string | null {
  const held = new Set(classes);
  return (
    looks
      .filter((look) => look.classes.every((name) => held.has(name)))
      .sort((a, b) => b.classes.length - a.classes.length)[0]?.path ?? null
  );
}

/** The parts a file draws again rather than uses, and how often. */
export function redrawnIn(
  path: string,
  html: string,
  looks: readonly Look[],
): DesignCheckDTO["files"][number]["redrawn"] {
  const others = looks.filter((look) => look.path !== path);
  if (others.length === 0) return [];
  const uses = new Map<string, number>();
  for (const tag of tagsOf(html)) {
    // A component's own tag may bear any class.
    const like = tag.name.startsWith("cb-") ? null : lookedLike(classesOf(tag), others);
    if (like) uses.set(like, (uses.get(like) ?? 0) + 1);
  }
  return [...uses].map(([component, count]) => ({ component, uses: count }));
}
