"use client";

import type { ClientProposalsDTO } from "@app/types/modules/proposals/dto";
import { PlayFrame } from "@/modules/boards/components/play-frame";
import { ClientProposals } from "@/modules/proposals/components/client-proposals";

/** A client's proposals, each page in the player's own frame: seen, never used. */
export function ClientPage(props: { shown: ClientProposalsDTO; token: string }) {
  return (
    <ClientProposals
      {...props}
      frame={(page, style) => <PlayFrame screen={page} style={style} />}
    />
  );
}
