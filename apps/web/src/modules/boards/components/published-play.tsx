"use client";

import { usePublicPresence } from "@app/data/modules/live/hooks";
import type { PublicPrototypeDTO } from "@app/types/modules/boards/dto";
import { useAddressRefresh } from "@/hooks/use-address-refresh";
import { PlayGround, Stage } from "./play-stage";
import { playQueryOf } from "./play-view";

/**
 * A published prototype at its own address (BRD-71): its screens, and no way to a board its reader was
 * not given. The server alone reads it, as it reads a public board (`public-play.tsx`).
 */
export function PublishedPlay({
  prototype: { name, device, screens, prototype, flows },
  token,
}: {
  prototype: PublicPrototypeDTO;
  token: string;
}) {
  useAddressRefresh();
  const presence = usePublicPresence(token);
  return (
    <PlayGround>
      <Stage
        name={name}
        screens={screens}
        prototype={prototype}
        flows={flows}
        hrefOf={(at) => ({
          pathname: "/p/[token]",
          params: { token },
          query: playQueryOf(at),
        })}
        openTo="anyone"
        presence={presence}
        published={{ device }}
      />
    </PlayGround>
  );
}
