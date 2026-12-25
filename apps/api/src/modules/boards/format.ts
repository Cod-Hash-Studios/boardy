import type { BoardHeld, BoardObject } from "@app/types/modules/boards/dto";
import type { Hold } from "@app/types/modules/boards/inputs";
import { marksAfter } from "@app/types/modules/boards/marks";

/** A thing's groups, lock and layer once a `hold` is applied (BRD-52); `null` when it has none. */
export function heldAfter(before: BoardHeld | null, change: Hold): BoardHeld | null {
  const { group = before?.group, locked = before?.locked, layer = before?.layer } = change;
  const held = {
    ...(group ? { group } : {}),
    ...(locked ? { locked } : {}),
    ...(typeof layer === "number" ? { layer } : {}),
  };
  return Object.keys(held).length > 0 ? held : null;
}

type Of<K extends BoardObject["kind"]> = Extract<BoardObject, { kind: K }>;

/**
 * An object redrawn by an editor that does not say `format: 2`, over the one stored (decision 0036):
 * the fields it cannot know stay as they are, one it does send wins. Marks follow the words it
 * changed. Another kind of object carries nothing over.
 *
 * A line keeps how hard it was pressed whatever is said: `2` is older than that field.
 */
export function keptUnknown(
  stored: BoardObject | null,
  sent: BoardObject,
  format?: 2,
): BoardObject {
  if (format && sent.kind !== "draw") return sent;
  switch (sent.kind) {
    case "note":
      return stored?.kind === "note"
        ? { ...angleOf(stored), ...sent, ...marksOf(stored, sent) }
        : sent;
    case "shape": {
      if (stored?.kind !== "shape") return sent;
      const { text, size, font, align } = stored;
      return {
        ...angleOf(stored),
        ...given({ text, size, font, align }),
        ...sent,
        ...marksOf(stored, sent),
      };
    }
    case "arrow": {
      if (stored?.kind !== "arrow") return sent;
      const { route, tail, label } = stored;
      return { ...given({ route, tail, label }), ...sent };
    }
    case "image":
      return stored?.kind === "image" ? { ...angleOf(stored), ...sent } : sent;
    case "draw": {
      if (stored?.kind !== "draw") return sent;
      const { pressures } = stored;
      return pressures?.length === sent.points.length ? { pressures, ...sent } : sent;
    }
  }
}

const angleOf = ({ angle }: Of<"note" | "shape" | "image">) => given({ angle });

function marksOf(stored: Of<"note" | "shape">, sent: Of<"note" | "shape">) {
  if (sent.marks || !stored.marks) return {};
  const before = stored.text ?? "";
  const marks = marksAfter(before, sent.text ?? before, stored.marks);
  return marks.length > 0 ? { marks } : {};
}

/** The fields that hold something: an absent one is not stored. */
function given<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
