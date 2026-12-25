"use client";

import type { LivePeer, LiveRoom } from "@app/data/modules/live/hooks";
import { UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, useSyncExternalStore } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Hint } from "@/components/ui/tooltip";
import { getInitials, hashColor } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Followed } from "./board-follow";

/** The avatars shown before the rest are counted. */
const SHOWN = 5;
/** The visitors' avatars shown before the rest are counted. */
const VISITORS_SHOWN = 3;

/**
 * Who else has the board open (BRD-08), in the board's bar: one avatar per person, however many
 * tabs, in the colour their cursor takes on the canvas. An avatar is a button: it follows that
 * person, or lets them go (BRD-44).
 */
export function BoardPresence({
  room,
  following,
  onFollow,
}: {
  room: LiveRoom;
  /** The person followed, by id. */
  following: string | null;
  onFollow: (person: Followed | null) => void;
}) {
  const t = useTranslations("boards.board.presence");
  const tabs = useSyncExternalStore(room.subscribe, room.people, room.people);
  // BRD-41: who reads the board by its public link has no name to show: counted together, last.
  const visiting = tabs.filter((peer) => peer.visitor);
  const visitors = visiting.length;
  const people = [
    ...new Map(tabs.filter((peer) => !peer.visitor).map((peer) => [peer.userId, peer])).values(),
  ];
  if (people.length === 0 && visitors === 0) return null;
  const shown = people.slice(0, SHOWN);
  const rest = people.length - shown.length;
  return (
    <ul aria-label={t("label")} className="flex items-center ps-3">
      {shown.map((person) => (
        <PersonAvatar
          key={person.userId}
          person={person}
          followed={person.userId === following}
          onFollow={onFollow}
        />
      ))}
      {rest > 0 ? (
        <li className="-ms-2 grid size-7 place-items-center rounded-full bg-muted type-caption text-muted-foreground">
          {t("more", { count: rest })}
        </li>
      ) : null}
      {visitors > 0 ? (
        <li className="-ms-2">
          <Hint label={t("visitors", { count: visitors })} side="bottom">
            {/* Each visitor an avatar as a person has, in the colour their tab takes, nameless. */}
            <span role="img" aria-label={t("visitors", { count: visitors })} className="flex">
              {visiting.slice(0, VISITORS_SHOWN).map((visitor, index) => (
                <span
                  key={visitor.userId}
                  aria-hidden
                  className={cn(
                    "grid size-7 place-items-center rounded-full",
                    index > 0 && "-ms-2",
                  )}
                  style={{
                    backgroundColor: hashColor(visitor.userId),
                    color: "var(--color-avatar-foreground)",
                  }}
                >
                  <UserRound className="size-3.5" />
                </span>
              ))}
              {visitors > VISITORS_SHOWN ? (
                <span
                  aria-hidden
                  className="-ms-2 grid h-7 min-w-7 place-items-center rounded-full bg-muted px-2 type-caption text-muted-foreground"
                >
                  +{visitors - VISITORS_SHOWN}
                </span>
              ) : null}
            </span>
          </Hint>
        </li>
      ) : null}
    </ul>
  );
}

function PersonAvatar({
  person,
  followed,
  onFollow,
}: {
  person: LivePeer;
  followed: boolean;
  onFollow: (person: Followed | null) => void;
}) {
  const t = useTranslations("boards.board.follow");
  return (
    <li className="-ms-2">
      <Hint label={t(followed ? "stop" : "start", { name: person.name })} side="bottom">
        <button
          type="button"
          aria-pressed={followed}
          onClick={() => onFollow(followed ? null : { userId: person.userId, name: person.name })}
          className={cn(
            "relative touch-target grid rounded-full transition-transform duration-(--duration-fast) ease-out hover:scale-110 focus-visible:focus-ring focus-visible:ring-ring active:scale-press",
            followed ? "follow-ring" : "outline-none",
          )}
          style={{ "--followed": hashColor(person.userId) } as CSSProperties}
        >
          <Avatar size="sm" className="size-7">
            {person.image ? <AvatarImage src={person.image} alt={person.name} /> : null}
            <AvatarFallback
              className="type-caption"
              style={{
                backgroundColor: hashColor(person.userId),
                color: "var(--color-avatar-foreground)",
              }}
            >
              {/* Who is there, read as a name; the button around it says what choosing them does. */}
              <span className="sr-only">{person.name}</span>
              <span aria-hidden>{getInitials(person.name)}</span>
            </AvatarFallback>
          </Avatar>
        </button>
      </Hint>
    </li>
  );
}
