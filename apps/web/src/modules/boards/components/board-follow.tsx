"use client";

import type { LivePeer, LiveRoom } from "@app/data/modules/live/hooks";
import { useMe } from "@app/data/modules/users/hooks";
import { useTranslations } from "next-intl";
import { type CSSProperties, useEffect, useEffectEvent, useRef } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { hashColor } from "@/lib/format";

/** How long who is followed may be gone, their page loaded again or their network cut, and be followed on. */
export const FOLLOW_GRACE_MS = 8000;

/** Who is followed: one person, however many tabs they hold. */
export interface Followed {
  userId: string;
  name: string;
  /** Someone who plays by a public link (BRD-73): they hear nothing, so are told of no follow. */
  visitor?: boolean | undefined;
}

/**
 * Following someone (BRD-44): the board lit all around in their colour, and a pill that names them
 * and lets them go. The engine shows their view; this holds what the page does around it: their
 * page followed when they change it, Escape, and the end once they left the board.
 */
export function BoardFollow({
  room,
  person,
  pageId,
  onPage,
  onEnd,
}: {
  room: LiveRoom;
  person: Followed;
  /** The page shown: theirs is opened in its place once they are on another. */
  pageId: string;
  onPage: (pageId: string) => void;
  onEnd: () => void;
}) {
  const t = useTranslations("boards.board.follow");
  const colour = hashColor(person.userId);
  const lit = { "--followed": colour } as CSSProperties;
  const me = useMe().data?.id;
  // Whether they followed this person already when the follow began: only their starting to, after,
  // hands the lead over, or two people choosing each other would each let go of the other.
  const followedBack = useRef<boolean | null>(null);
  const gone = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lost = useEffectEvent(() => {
    toast.info(t("left", { name: person.name }));
    onEnd();
  });
  const heard = useEffectEvent(
    (peers: ReadonlyMap<string, Pick<LivePeer, "userId" | "pageId" | "follows">>) => {
      const theirs = [...peers.values()].filter((peer) => peer.userId === person.userId);
      if (theirs.length === 0) {
        gone.current ??= setTimeout(lost, FOLLOW_GRACE_MS);
        return;
      }
      clearTimeout(gone.current);
      gone.current = undefined;
      const back = me !== undefined && theirs.some((peer) => peer.follows === me);
      const was = followedBack.current;
      followedBack.current = back;
      if (back && was === false) {
        toast.info(t("led", { name: person.name }));
        onEnd();
        return;
      }
      if (theirs.some((peer) => peer.pageId === pageId)) return;
      const elsewhere = theirs.find((peer) => peer.pageId !== null)?.pageId;
      if (elsewhere) onPage(elsewhere);
    },
  );
  useEffect(() => {
    followedBack.current = room
      .people()
      .some((peer) => peer.userId === person.userId && peer.follows === me);
    room.follow(person.visitor ? null : person.userId);
    const off = room.onMoves(heard);
    return () => {
      off();
      clearTimeout(gone.current);
      gone.current = undefined;
      room.follow(null);
    };
  }, [room, person.userId, person.visitor, me]);
  const ended = useEffectEvent(onEnd);
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") ended();
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, []);
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute inset-0 follow-halo" style={lit}>
        <div className="absolute inset-0 animate-pulse follow-glow motion-reduce:animate-none" />
      </div>
      <div className="pointer-events-none absolute inset-x-3 top-17 flex justify-center">
        <div
          role="status"
          className="pointer-events-auto flex min-h-11 items-center gap-3 rounded-surface board-surface py-1 ps-4 pe-2 duration-(--duration-base) ease-out animate-in fade-in-0 slide-in-from-top-2"
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: colour }}
          />
          <span className="type-body-strong">{t("following", { name: person.name })}</span>
          <Button variant="secondary" size="sm" onClick={onEnd}>
            {t("end")}
          </Button>
        </div>
      </div>
    </>
  );
}
