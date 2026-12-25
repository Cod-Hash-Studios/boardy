import type { ProposalDifference } from "@app/types/modules/proposals/dto";
import type { ChangeProposalInput } from "@app/types/modules/proposals/inputs";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import type { ElementNameDTO } from "@app/types/modules/screens/dto";
import { AppError } from "../../common/errors";
import { elementsOf, ID_ATTRIBUTE, keepIds, nameOf, sizesOf, withIdsAt } from "../screens";
import { applied } from "./apply";
import { PastSearch, placesIn, UnreadSelector } from "./selectors";

/**
 * What a proposal as it is sent makes of one screen's file: each element found by its selector and
 * named by an id in the file, nothing taken that would not show. Pure.
 */

export const refused = (message: string) => new AppError(message, "VALIDATION_ERROR");

/** What a difference weighs in its row, within its bound. */
export function weightOf(difference: ProposalDifference): number {
  const bytes = Buffer.byteLength(JSON.stringify(difference));
  if (bytes > PROPOSAL_LIMITS.differenceBytes)
    throw refused(
      `A proposal's elements, words and mood hold ${PROPOSAL_LIMITS.differenceBytes / 1000} KB at most, a whole \`file\` apart`,
    );
  return bytes;
}

type Sent = Pick<ChangeProposalInput, "layout" | "content">;

export interface Drafted {
  /** The screen's file with the ids its elements were given; the very file when they had theirs. */
  base: string;
  /** The whole file it brings, `null` for a few elements. */
  file: string | null;
  layout: Omit<ProposalDifference["layout"][number], "screenId">[];
  content: Omit<ProposalDifference["content"][number], "screenId">[];
  elements: (ElementNameDTO & { id: string })[];
}

/** The place of the one element each selector finds, the file read once however many they are. */
function placesOf(html: string, selectors: readonly string[], path: string): Map<string, number> {
  const found = () => {
    try {
      return placesIn(html, selectors);
    } catch (error) {
      if (error instanceof UnreadSelector)
        throw refused(
          `${error.message} is no selector read here: a tag, a class, an id, an attribute`,
        );
      if (error instanceof PastSearch)
        throw refused(
          `These elements take too long to find in ${path}: ask for fewer at once, each by its id`,
        );
      throw error;
    }
  };
  return new Map(
    [...found()].map(([selector, { count, first }]) => {
      if (count === 1) return [selector, first];
      throw refused(
        `${selector} finds ${count} elements in ${path}, and one is needed: be more precise, or read the screen again`,
      );
    }),
  );
}

const END = "cb-end";

/** A file's elements, how many each is with all it holds, and the place each id names. */
interface Named {
  elements: ReturnType<typeof elementsOf>["elements"];
  sizes: readonly number[];
  places: ReadonlyMap<string, number>;
}

/**
 * The html that takes an element's place, as it is kept: it bears the id it replaces when it is one
 * element, and no id of another's. One that would open or close what stands around it is refused.
 */
function replacement(
  { elements, sizes, places }: Named,
  at: number,
  id: string,
  html: string,
  selector: string,
): string {
  const around: string[] = [];
  for (let up = elements[at]?.parent ?? null; up !== null; up = elements[up]?.parent ?? null)
    around.unshift(elements[up]?.tag ?? "");
  const opened = around.map((tag) => `<${tag}>`).join("");
  const read = elementsOf(`${opened}${html}<${END}></${END}>`).elements;
  const end = read.findIndex((element) => element.tag === END);
  if (end === -1 || read[end]?.parent !== (around.length > 0 ? around.length - 1 : null))
    throw refused(`The html for ${selector} leaves a tag open, or closes one that is not its own`);
  // What stands in an element follows it.
  const stoodIn = (named: string) => {
    const place = places.get(named) ?? -1;
    return place > at && place < at + (sizes[at] ?? 1);
  };
  const roots = elementsOf(html).elements.filter((element) => element.parent === null);
  let place = 0;
  return new HTMLRewriter()
    .on("*", {
      element(element) {
        const root = place++ === 0 && roots.length === 1;
        if (root) element.setAttribute(ID_ATTRIBUTE, id);
        else if (!stoodIn(element.getAttribute(ID_ATTRIBUTE) ?? ""))
          element.removeAttribute(ID_ATTRIBUTE);
      },
    })
    .transform(html);
}

/** The changes a proposal makes to one screen, put on its file as it is now. */
export function drafted(path: string, html: string, sent: Sent): Drafted {
  const [whole, ...others] = sent.layout.filter((one) => one.file !== undefined);
  if (whole && (others.length > 0 || sent.layout.length > 1))
    throw refused(`${path}: a whole file, or elements, not both`);
  const read = whole?.file === undefined ? html : keepIds(html, whole.file).html;
  const selectors = [
    ...sent.layout.flatMap(({ element }) => (element === undefined ? [] : [element])),
    ...sent.content.map(({ element }) => element),
  ];
  const places = placesOf(read, selectors, path);
  const named = selectors.map((selector) => ({ selector, at: places.get(selector) ?? 0 }));
  const twice = named.find((one, index) => named.findIndex(({ at }) => at === one.at) !== index);
  if (twice) throw refused(`${twice.selector} is changed twice in ${path}: say it once`);
  const given = withIdsAt(
    read,
    named.map(({ at }) => at),
  );
  if (!given) throw refused(`A proposal changes what ${path} shows: send its whole file instead`);
  const ids = new Map(
    named.map(({ selector, at }) => [selector, { at, id: given.ids.get(at) ?? "" }]),
  );
  const of = (selector: string) => ids.get(selector) ?? { at: 0, id: "" };
  const file = elementsOf(given.html);
  const around: Named = {
    elements: file.elements,
    sizes: sizesOf(file),
    places: new Map(
      file.elements.flatMap(({ at, attributes }) => {
        const id = attributes.get(ID_ATTRIBUTE);
        return id === undefined ? [] : [[id, at] as const];
      }),
    ),
  };
  const layout = sent.layout.flatMap(({ element, html: made }) => {
    if (element === undefined || made === undefined) return [];
    const { at, id } = of(element);
    return [{ id, html: made === "" ? "" : replacement(around, at, id, made, element) }];
  });
  const content = sent.content.map(({ element, text, src }) => ({
    id: of(element).id,
    ...(text === undefined ? {} : { text }),
    ...(src === undefined ? {} : { src }),
  }));
  const { lost } = applied(given.html, { layout, content, mood: {} });
  const missed = named.find(({ at }) => lost.includes(given.ids.get(at) ?? ""));
  if (missed)
    throw refused(
      `${missed.selector} in ${path} cannot be changed so: words go to an element that holds no other, \`src\` to an image, and what stands in a replaced element is written in its html`,
    );
  return {
    base: whole ? html : given.html,
    file: whole ? given.html : null,
    layout,
    content,
    elements: named.flatMap(({ at }) => {
      const element = file.elements[at];
      return element ? [{ id: given.ids.get(at) ?? "", ...nameOf(file, element) }] : [];
    }),
  };
}
