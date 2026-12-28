"use client";

import { ApiRequestError } from "@app/data/api-client";
import type { HostedWay } from "@app/types/modules/hosted/enums";
import { HOSTED_LIMITS } from "@app/types/modules/hosted/limits";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useErrorMessage } from "@/hooks/use-error-message";
import { useBridge } from "@/lib/local-agents";
import { cn } from "@/lib/utils";

const OTHERS = ["console", "sso"] as const satisfies readonly HostedWay[];
const QUIET =
  "rounded-control underline underline-offset-4 hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring";

/**
 * HST-01 to HST-03: three gestures. The provider's page opens, its code is pasted here, and the agent
 * is plugged in. The code is held by the field alone, emptied as it leaves.
 */
export function PlugAgent({
  scene = false,
  className,
}: {
  /** Drawn at the size of the start's own actions. */
  scene?: boolean;
  className?: string;
}) {
  const t = useTranslations("hosted");
  const errorMessage = useErrorMessage("hosted.errors");
  const plug = useBridge()?.hosted;
  const [address, setAddress] = useState<string | null>(null);
  const [opening, setOpening] = useState<HostedWay | null>(null);
  const [passing, setPassing] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (address) field.current?.focus();
  }, [address]);

  async function open(way: HostedWay) {
    if (!plug || opening) return;
    setWrong(null);
    setOpening(way);
    // Opened by the press itself: a browser stops a page that opens later.
    const page = window.open("about:blank", "_blank");
    if (page) page.opener = null;
    try {
      const found = await plug.begin(way);
      setAddress(found);
      page?.location.replace(found);
    } catch (error) {
      page?.close();
      setWrong(errorMessage(error));
    }
    setOpening(null);
  }

  async function pass() {
    const code = field.current?.value.trim() ?? "";
    if (!plug || !code || passing || !field.current) return;
    field.current.value = "";
    setWrong(null);
    setPassing(true);
    try {
      await plug.code(code);
    } catch (error) {
      setWrong(errorMessage(error));
      // The sign-in is over: another begins at the provider's.
      if (error instanceof ApiRequestError && error.code === "HOSTED_CODE_REFUSED")
        setAddress(null);
      else field.current?.focus();
    }
    setPassing(false);
  }

  return (
    <div className={cn("flex flex-col items-start gap-4", className)}>
      {address ? (
        <form
          className="flex w-full max-w-md flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void pass();
          }}
        >
          <Input
            ref={field}
            // Never a password's field: a browser would offer to keep the code.
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={HOSTED_LIMITS.code}
            aria-label={t("code")}
            aria-invalid={wrong !== null}
            placeholder={t("code")}
            className={cn("min-w-48 flex-1", scene && "h-13 rounded-full px-5")}
          />
          <Button type="submit" pending={passing} className={cn(scene && "scene-action")}>
            {t("plug")}
          </Button>
        </form>
      ) : (
        <Button
          pending={opening !== null}
          className={cn(scene && "scene-action")}
          onClick={() => open("plan")}
        >
          {t("open")}
        </Button>
      )}
      <p className="flex flex-wrap gap-x-3 type-body text-muted-foreground">
        {address ? (
          <a href={address} target="_blank" rel="noreferrer" className={QUIET}>
            {t("again")}
          </a>
        ) : (
          <>
            {t("or")}
            {OTHERS.map((way) => (
              <button key={way} type="button" className={QUIET} onClick={() => open(way)}>
                {t(way)}
              </button>
            ))}
          </>
        )}
      </p>
      {wrong && (
        <p role="alert" className="max-w-md type-body text-destructive-text">
          {wrong}
        </p>
      )}
    </div>
  );
}
