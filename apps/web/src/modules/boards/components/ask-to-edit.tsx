"use client";

import { useAskToEdit } from "@app/data/modules/access/hooks";
import type { EditRequestAnswerDTO } from "@app/types/modules/access/dto";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useOncePer } from "@/hooks/use-once-per";
import { useOutcome } from "@/hooks/use-outcome";
import { Link, useRouter } from "@/i18n/navigation";
import { isSignedIn } from "../hooks";
import { SignInDialog } from "./sign-in-dialog";

/**
 * SHR-10 to SHR-13: one round of asking to change a board read by its public link. Signed out, the
 * sign-in page opens over the board and comes back to ask (`?ask=edit`); signed in, who may already
 * change it is sent to it, an invitation waiting for their address is offered, else the request goes.
 */
export function AskToEdit({
  token,
  round,
  signIn,
}: {
  token: string;
  /** Each press a new one: the round runs once for each. */
  round: number;
  signIn?: ((next: string) => ReactNode) | undefined;
}) {
  const t = useTranslations("boards.shared");
  const router = useRouter();
  const ask = useAskToEdit();
  const say = useOutcome("boards.errors");
  // What asking opened over the board: the sign-in, or the invitations waiting for the address.
  const [asking, setAsking] = useState<
    null | "signIn" | Extract<EditRequestAnswerDTO, { status: "invited" }>["invitations"]
  >(null);

  useOncePer(round, async () => {
    if (!(await isSignedIn())) {
      setAsking("signIn");
      return;
    }
    setAsking(null);
    const asked = await say(ask.mutateAsync({ token }));
    if (!asked) return;
    const answer = asked.value;
    if (answer.status === "open")
      router.push({ pathname: "/boards/[boardId]", params: { boardId: answer.boardId } });
    else if (answer.status === "invited") setAsking(answer.invitations);
    else toast.success(t(answer.already ? "askAlready" : "askSent"));
  });

  return (
    <>
      {signIn && asking === "signIn" ? (
        // The sign-in page itself, in a window over the board: its form beside its board.
        <SignInDialog
          open
          onOpenChange={(open) => setAsking(open ? "signIn" : null)}
          title={t("signInTitle")}
        >
          {signIn(`${window.location.pathname}?ask=edit`)}
        </SignInDialog>
      ) : null}
      <ResponsiveDialog
        open={Array.isArray(asking)}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={t("invitedTitle")}
        description={t("invitedDescription")}
      >
        <div className="flex flex-col gap-2">
          {Array.isArray(asking)
            ? asking.map((invitation) => (
                <Link
                  key={invitation.id}
                  href={{ pathname: "/invitations/[id]", params: { id: invitation.id } }}
                  className={buttonVariants()}
                >
                  {t("invitedAccept", { organization: invitation.organization })}
                </Link>
              ))
            : null}
        </div>
      </ResponsiveDialog>
    </>
  );
}
