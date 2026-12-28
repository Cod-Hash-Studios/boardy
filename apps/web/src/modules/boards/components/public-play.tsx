"use client";

import { usePublicPresence } from "@app/data/modules/live/hooks";
import type { PublicBoardDTO } from "@app/types/modules/boards/dto";
import { useAddressRefresh } from "@/hooks/use-address-refresh";
import { PlayGround, Stage } from "./play-stage";
import { playQueryOf } from "./play-view";

/**
 * The prototype of a board's page by its public link (PRO-09): what the link already shows, played,
 * and nothing more. The server alone reads a public board, within a bound a minute, so going from a
 * screen to another moves the address without asking it again; it is asked before the screens'
 * addresses end.
 */
export function PublicPlay({ board, token }: { board: PublicBoardDTO; token: string }) {
  useAddressRefresh();
  const presence = usePublicPresence(token);
  const { page } = board;
  return (
    <PlayGround>
      <Stage
        name={`${board.name} · ${page.name}`}
        screens={page.screens}
        prototype={board.prototype}
        flows={board.flows}
        hrefOf={(at) => ({
          pathname: "/shared/[token]/play",
          params: { token },
          query: { page: page.id, ...playQueryOf(at) },
        })}
        back={{ pathname: "/shared/[token]", params: { token }, query: { page: page.id } }}
        openTo="anyone"
        presence={presence}
      />
    </PlayGround>
  );
}
