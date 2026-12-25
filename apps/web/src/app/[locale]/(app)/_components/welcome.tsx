"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Confetti } from "@/components/confetti";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ConnectAccount } from "@/modules/agents/components/connect-account";
import { useWelcome } from "@/stores/welcome";

/** How long the paper falls and the app waits under it, in milliseconds. */
const CELEBRATION_MS = 3200;

/**
 * A person's first arrival (ONB-09): a wide window over the app, which says how their own agent is
 * linked to it, the connector's address ready to copy.
 * "Plus tard" asks once before it leaves, in the window itself; "Commencer" closes it under a
 * burst of paper and one word, the app held still a few seconds. Owed once the onboarding is
 * finished, on the browser it was finished in; the preferences show it again.
 */
export function Welcome() {
  const t = useTranslations("dashboard.welcome");
  const ready = useWelcome((state) => state.ready);
  const due = useWelcome((state) => state.due);
  const settle = useWelcome((state) => state.settle);
  const [leaving, setLeaving] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const open = ready && due && !celebrating;

  const close = () => {
    settle();
    setLeaving(false);
  };
  const start = () => {
    setCelebrating(true);
    close();
  };

  return (
    <>
      <Dialog
        open={open}
        // Escape, or a press beside the window, is "Plus tard": it asks before it leaves.
        onOpenChange={(next) => {
          if (!next) setLeaving(true);
        }}
      >
        <DialogContent showCloseButton={false} className="max-w-3xl gap-(--spacing-section) p-6">
          <div className="flex flex-col items-center gap-2 text-center">
            <DialogTitle className="type-title">{t("connect.title")}</DialogTitle>
            <DialogDescription className="max-w-prose text-balance">
              {t("connect.description")}
            </DialogDescription>
          </div>
          <ConnectAccount centred />
          {leaving ? (
            <div
              role="alert"
              className="flex animate-in flex-wrap items-center justify-between gap-3 rounded-surface bg-muted p-3 ps-4 dark:bg-card duration-(--duration-fast) ease-(--ease-out) fade-in-0 motion-reduce:animate-none"
            >
              <p className="min-w-0 flex-1 type-body">{t("later.confirm")}</p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLeaving(false)}>
                  {t("later.stay")}
                </Button>
                <Button variant="secondary" onClick={close}>
                  {t("later.leave")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <Button variant="ghost" onClick={() => setLeaving(true)}>
                {t("later.action")}
              </Button>
              <Button onClick={start}>{t("start")}</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {celebrating ? <Celebration word={t("done")} onDone={() => setCelebrating(false)} /> : null}
    </>
  );
}

/**
 * The moment the app is theirs: the paper thrown over the whole window and one word in its middle,
 * the app held still under it until the paper has fallen.
 */
function Celebration({ word, onDone }: { word: string; onDone: () => void }) {
  return (
    <div
      role="status"
      className={cn(
        "fixed inset-0 z-50 grid animate-in place-items-center bg-background/80 duration-(--duration-base) ease-(--ease-out) fade-in-0",
      )}
    >
      <p className="scale-200 animate-in type-display duration-(--duration-spring) ease-(--ease-spring-flick) zoom-in-90 fade-in-0 motion-reduce:animate-none">
        {word}
      </p>
      <Confetti duration={CELEBRATION_MS} onDone={onDone} />
    </div>
  );
}
