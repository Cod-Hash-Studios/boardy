"use client";

import { useBoardPicture } from "@app/data/modules/library/hooks";
import { useUploadBoardFile } from "@app/data/modules/screens/hooks";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import {
  besideAll,
  holding,
  isPinned,
  nextIn,
  pinned,
  REFERENCES_SECTION,
} from "@app/types/modules/library/pinned";
import type { BoardFileDTO } from "@app/types/modules/screens/dto";
import { useTranslations } from "next-intl";
import { useFailure } from "@/components/page-banner";
import { useErrorMessage } from "@/hooks/use-error-message";
import { sayFull } from "@/stores/full-organization";
import type { NodeChange } from "../engine/changes";
import type { PageSnapshot, PageStore } from "../engine/page-store";
import { containerAt } from "../engine/tree";
import type { Point, ToPin } from "./board-events";
import { IMAGE_MAX_SIDE, sizeAt, sizeOf } from "./use-place-image";

/** The picture and the credit of a reference on the page already, by their ids (LIB-14). */
export function pinnedOn({ nodes }: PageSnapshot, card: Pick<LibraryCardDTO, "url">): string[] {
  const credit = [...nodes.values()].find(
    ({ object }) => object?.kind === "note" && isPinned(card, [object.text]),
  );
  if (!credit) return [];
  const group = credit.object?.group?.[0];
  return [...nodes.values()].flatMap(({ id, object }) =>
    id === credit.id || (group && object?.group?.includes(group)) ? [id] : [],
  );
}

/**
 * What puts a reference on a page (LIB-13, LIB-15): where it was let go, in the section that holds that
 * place; asked with no place, with the others in their section, made beside what the page holds.
 */
export function pinChanges(
  page: PageSnapshot,
  card: Pick<LibraryCardDTO, "id" | "site" | "url" | "width" | "height">,
  { fileKey, url }: Pick<BoardFileDTO, "fileKey" | "url">,
  at: Point | null,
  newId: () => string = () => crypto.randomUUID(),
): NodeChange[] {
  const { nodes, screens } = page;
  const drawnAt = (corner: Point, parentId: string | null) => {
    const { image: picture, note, group } = pinned(card, corner);
    const of = { kind: "object", parentId, name: "" } as const;
    const changes: NodeChange[] = [
      {
        type: "node.create",
        node: { ...of, id: newId(), ...picture, object: { kind: "image", fileKey, url, group } },
      },
      {
        type: "node.create",
        node: {
          ...of,
          id: newId(),
          ...note.box,
          object: { kind: "note", text: note.text, marks: note.marks, group },
        },
      },
    ];
    return { changes, boxes: [picture, note.box] };
  };
  if (at) {
    const { image } = pinned(card, { x: 0, y: 0 });
    const corner = { x: Math.round(at.x - image.w / 2), y: Math.round(at.y - image.h / 2) };
    return drawnAt(corner, containerAt(page, at.x, at.y)?.id ?? null).changes;
  }
  const section = [...nodes.values()].find(
    ({ kind, name, parentId }) =>
      kind === "section" && parentId === null && name === REFERENCES_SECTION,
  );
  if (section) {
    const held = [...nodes.values()].filter(({ parentId }) => parentId === section.id);
    const { changes, boxes } = drawnAt(nextIn(section, held), section.id);
    return [{ type: "node.resize", id: section.id, ...holding(section, boxes) }, ...changes];
  }
  const begun = { ...besideAll([...nodes.values(), ...screens.values()]), w: 0, h: 0 };
  const id = newId();
  const { changes, boxes } = drawnAt(nextIn(begun, []), id);
  return [
    {
      type: "node.create",
      node: {
        id,
        kind: "section",
        parentId: null,
        name: REFERENCES_SECTION,
        object: null,
        ...holding(begun, boxes),
      },
    },
    ...changes,
  ];
}

/** Puts what the library hands over on the page: its picture sent first, then drawn in one step to undo. */
export function usePin(boardId: string, store: PageStore) {
  const picture = useBoardPicture();
  const upload = useUploadBoardFile();
  const errorMessage = useErrorMessage("screens.errors");
  const t = useTranslations("screens.errors");
  const fail = useFailure();
  return async (
    { one, at }: Pick<ToPin, "one" | "at">,
    { centre, show }: { centre: Point; show: (ids: readonly string[]) => void },
  ): Promise<boolean> => {
    if (one.kind === "file") {
      const size = await sizeOf(one.file);
      if (!size) {
        fail(t("FILE_TYPE_REFUSED"));
        return false;
      }
      try {
        const file = await upload.mutateAsync({ boardId, file: one.file });
        const as = { id: crypto.randomUUID(), site: "", url: "", width: size.w, height: size.h };
        // With the others, and nobody to credit.
        store.apply(
          pinChanges(store.read(), as, file, null).filter(
            (change) => !(change.type === "node.create" && change.node.object?.kind === "note"),
          ),
        );
        return true;
      } catch (error) {
        sayFull(error);
        fail(errorMessage(error));
        return false;
      }
    }
    const own = one.kind === "own" ? one : null;
    const card = one.kind === "reference" ? one.card : null;
    const there = card ? pinnedOn(store.read(), card) : [];
    if (there.length > 0) {
      show(there);
      return true;
    }
    try {
      const file = await picture.mutateAsync({
        boardId,
        ...(card ? { reference: card.id } : { asset: own?.name ?? "" }),
      });
      if (card) {
        // Put there meanwhile, by an agent or by another hand.
        const now = store.read();
        const already = pinnedOn(now, card);
        if (already.length > 0) {
          show(already);
          return true;
        }
        const changes = pinChanges(now, card, file, at);
        store.apply(changes);
        if (!at)
          show(
            changes.flatMap((change) =>
              change.type === "node.create" && change.node.kind === "object"
                ? [change.node.id]
                : [],
            ),
          );
        return true;
      }
      const { w = IMAGE_MAX_SIDE, h = IMAGE_MAX_SIDE } = file.size ?? {};
      const size = sizeAt(w, h);
      const middle = at ?? centre;
      store.apply([
        {
          type: "node.create",
          node: {
            id: crypto.randomUUID(),
            kind: "object",
            parentId: null,
            name: "",
            x: Math.round(middle.x - size.w / 2),
            y: Math.round(middle.y - size.h / 2),
            ...size,
            object: { kind: "image", fileKey: file.fileKey, url: file.url },
          },
        },
      ]);
      return true;
    } catch (error) {
      sayFull(error);
      fail(errorMessage(error));
      return false;
    }
  };
}
