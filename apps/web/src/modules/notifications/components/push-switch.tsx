"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useOutcome } from "@/hooks/use-outcome";
import {
  disablePush,
  enablePush,
  type PushPermission,
  pushIsOn,
  pushPermission,
  type WebPushKeys,
} from "@/lib/push/push";

/** Push in this browser. It asks the browser's permission on the person's click and nowhere else. */
export function PushSwitch({ keys }: { keys: WebPushKeys | null }) {
  const t = useTranslations("notifications.preferences.push");
  const say = useOutcome("notifications.errors");
  const userId = useMe().data?.id ?? null;
  // Read once mounted, because the server has no browser to ask.
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [on, setOn] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setPermission(pushPermission());
    setOn(userId !== null && pushIsOn(userId));
  }, [userId]);
  if (!keys || permission === null || userId === null) return null;

  function change(enabled: boolean) {
    if (!keys || userId === null) return;
    setPending(true);
    // `enablePush()` asks before its first `await`, so the request stays inside this click.
    const act: Promise<unknown> = enabled
      ? enablePush(keys, userId).then((answer) => {
          setPermission(answer);
          setOn(answer === "granted");
          return answer;
        })
      : disablePush(keys).then(() => setOn(false));
    void say(act).finally(() => setPending(false));
  }

  const unavailable = permission === "unsupported" || permission === "denied";
  const sentence =
    permission === "unsupported"
      ? t("unsupported")
      : permission === "denied"
        ? t("blocked")
        : on
          ? t("on")
          : t("off");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Switch
          id="push-this-browser"
          checked={on && !unavailable}
          disabled={unavailable || pending}
          aria-describedby="push-this-browser-state"
          onCheckedChange={change}
        />
        <Label htmlFor="push-this-browser" className="type-body-strong">
          {t("label")}
        </Label>
      </div>
      <p id="push-this-browser-state" className="type-caption text-muted-foreground">
        {sentence}
      </p>
    </div>
  );
}
