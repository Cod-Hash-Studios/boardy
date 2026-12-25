"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { AgentMark, type AgentMarkName } from "./agent-mark";
import { CopyBox, connectorAddress } from "./copy-box";

/** The agents a person links first, in the order they are offered, each under its maker's mark. */
const CLIENTS = ["claude", "chatgpt", "cursor", "claudeCode", "codex"] as const;
type Client = (typeof CLIENTS)[number];
const MARK_OF: Readonly<Record<Client, AgentMarkName>> = {
  claude: "claude",
  chatgpt: "openai",
  cursor: "cursor",
  claudeCode: "claude",
  codex: "openai",
};

/**
 * AGT-03, the way most people take: the product's one address, pasted into the agent they already
 * use, which then signs them in and is linked to their account. The agent chosen says, in one
 * line, where the address goes in it. No key is made here, none is kept.
 */
export function ConnectAccount({ centred = false }: { centred?: boolean }) {
  const t = useTranslations("agents.connect");
  const [client, setClient] = useState<Client>("claude");
  return (
    <div className={cn("flex flex-col gap-(--spacing-form)", centred && "items-center")}>
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label={t("clients")}
        value={client}
        onValueChange={(value) => value && setClient(value as Client)}
        className={cn("flex-wrap", centred && "justify-center")}
      >
        {CLIENTS.map((one) => (
          <ToggleGroupItem
            key={one}
            value={one}
            className="gap-2 transition-transform duration-(--duration-base) ease-(--ease-out) hover:-translate-y-1 motion-reduce:hover:translate-y-0"
          >
            <AgentMark name={MARK_OF[one]} className="size-4 shrink-0" />
            {t(`names.${one}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <CopyBox label={t("address")} value={connectorAddress()} className="w-full" />
      <p
        className={cn(
          "max-w-prose type-body text-muted-foreground",
          centred && "text-center text-balance",
        )}
      >
        {t(`how.${client}`)}
      </p>
    </div>
  );
}
