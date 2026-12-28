"use client";

import type { LocalAgent } from "@app/types/modules/agents/local";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { headed } from "@/components/references/picture";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { useOutcome } from "@/hooks/use-outcome";
import { lookAgain, useBridge } from "@/lib/local-agents";
import { PlugAgent } from "./plug-agent";

/** HST-08: the person's hosted agent among their agents, plugged in or unplugged; nothing where none is hosted. */
export function HostedAgent() {
  const t = useTranslations("hosted");
  const id = useId();
  const bridge = useBridge();
  const say = useOutcome("hosted.errors");
  const [agent, setAgent] = useState<LocalAgent | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!bridge?.hosted) return;
    let left = false;
    const stop = lookAgain(
      () =>
        void bridge.agents().then(
          ([found]) => {
            if (!left) setAgent(found ?? null);
          },
          () => {},
        ),
    );
    return () => {
      left = true;
      stop();
    };
  }, [bridge]);
  const plug = bridge?.hosted;
  if (!plug || !agent) return null;

  async function unplug() {
    setLeaving(true);
    if (plug) await say(plug.out());
    setLeaving(false);
  }

  const isIn = agent.state === "ready";
  return (
    <SettingsGroup title={t("title")}>
      <SettingRow
        id={id}
        label={t("agent")}
        help={t(isIn ? (agent.plan ? "pluggedPlan" : "plugged") : "out", {
          plan: headed(agent.plan ?? ""),
        })}
      >
        {isIn ? (
          <ConfirmAction
            title={t("unplug.title")}
            description={t("unplug.description")}
            confirmLabel={t("unplug.action")}
            destructive
            onConfirm={() => void unplug()}
            trigger={
              <Button variant="secondary" pending={leaving}>
                {t("unplug.action")}
              </Button>
            }
          />
        ) : (
          <PlugAgent />
        )}
      </SettingRow>
    </SettingsGroup>
  );
}
