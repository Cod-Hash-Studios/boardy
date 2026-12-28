"use client";

import { useProjects } from "@app/data/modules/projects/hooks";
import { useState } from "react";
import { Glow } from "@/components/ambience";
import { Page } from "@/components/page";
import type { LibraryPicture } from "@/components/references/picture";
import { FieldMarks } from "@/modules/agents/components/field-marks";
import { RecentRow } from "@/modules/boards/components/recent-row";
import { ReceivedInvitations } from "@/modules/organizations/components/received-invitations";
import { HomeAsk } from "@/modules/start/components/home-ask";
import { START_ACTIONS } from "./start-actions";

/** The home (STA-28): what to make next, then what was made last, then what to start from. */
export function Home({ shelf }: { shelf: readonly LibraryPicture[] }) {
  const hasNoProject = useProjects().data?.length === 0;
  // Kept until the page is left: the project just named joins the list before its form has opened it.
  const [isFirst, setFirst] = useState(hasNoProject);
  if (hasNoProject && !isFirst) setFirst(true);
  return (
    <Page width="wide">
      <Glow colours={shelf.flatMap(({ colours = [] }) => colours)} />
      <ReceivedInvitations />
      <HomeAsk shelf={shelf} marks={<FieldMarks />}>
        {isFirst && START_ACTIONS.map(({ id, Action }) => <Action key={id} />)}
        <RecentRow />
      </HomeAsk>
    </Page>
  );
}
