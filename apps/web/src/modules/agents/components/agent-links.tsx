"use client";

import {
  useAgentLinks,
  useRevokeAgentLink,
  useUpdateAgentLink,
} from "@app/data/modules/agents/hooks";
import type { AgentLinkDTO, CreatedAgentLinkDTO } from "@app/types/modules/agents/dto";
import type { AgentCapability, AgentLinkKind } from "@app/types/modules/agents/enums";
import { Sparkle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { RowActions } from "@/components/data-table/row-actions";
import { QueryState } from "@/components/query-state";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { RowsSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useRemovalFocus } from "@/hooks/use-removal-focus";
import { cn } from "@/lib/utils";
import { CreateLinkForm, DRAWN_CAPABILITIES, ScopeForm, SecretOnce } from "./agent-link-form";
import { ScopeNames } from "./agent-scope";
import { ConnectAccount } from "./connect-account";

/** An agent's mark: the warm tint of the project logos, its sparkle white on it in both themes. */
const AGENT_MARK = {
  backgroundColor: "var(--color-project-orange)",
  color: "var(--color-project-mark)",
};

/**
 * SET · Agents · Main: the way most people take first, their account linked to the agent they
 * already use by the product's one address; then the agents linked, and what the one chosen may
 * do; then the two other ways, a key limited to some projects and a folder on the machine, each
 * made in a window of its own. A person sees their own links; an `owner` or an `admin`, the
 * organization's, the API answering each its own.
 */
export function AgentLinks() {
  const t = useTranslations("agents");
  const links = useAgentLinks();
  const removal = useRemovalFocus();
  const connectId = useId();
  // The kind being made, kept while its window closes so its title does not change as it leaves.
  const [kind, setKind] = useState<AgentLinkKind>("connector");
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<CreatedAgentLinkDTO | null>(null);
  const closeMaking = (open: boolean) => {
    setMaking(open);
    if (!open) setMade(null);
  };
  const link = (chosen: AgentLinkKind) => {
    setKind(chosen);
    setMaking(true);
  };
  return (
    <div {...removal} className={cn(removal.className, "flex flex-col gap-(--spacing-section)")}>
      <section
        aria-labelledby={connectId}
        className="flex flex-col gap-(--spacing-form) rounded-surface bg-card p-4"
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={connectId} className="type-heading">
              {t("connect.title")}
            </h2>
            <Badge variant="secondary">{t("connect.recommended")}</Badge>
          </div>
          <p className="type-body text-muted-foreground">{t("connect.note")}</p>
        </div>
        <ConnectAccount />
      </section>
      <QueryState query={links} skeleton={<RowsSkeleton rows={2} />} error={t("loadError")}>
        {(data) => (data.length > 0 ? <Linked links={data} /> : null)}
      </QueryState>
      <SettingsGroup title={t("ways.title")}>
        {(["connector", "folder"] as const).map((way) => (
          <SettingRow
            key={way}
            id={`agent-way-${way}`}
            label={t(`ways.${way}.title`)}
            help={t(`ways.${way}.note`)}
          >
            <Button variant="secondary" onClick={() => link(way)}>
              {t(`ways.${way}.action`)}
            </Button>
          </SettingRow>
        ))}
      </SettingsGroup>
      <ResponsiveDialog
        open={making}
        onOpenChange={closeMaking}
        wide
        title={
          made
            ? t("secret.title", { name: made.name })
            : t(kind === "connector" ? "create.connectorTitle" : "create.title")
        }
      >
        {made ? (
          <SecretOnce made={made} onDone={() => closeMaking(false)} />
        ) : (
          <CreateLinkForm kind={kind} onMade={setMade} />
        )}
      </ResponsiveDialog>
    </div>
  );
}

/** "Agents reliés", one chosen at a time, then what the chosen one may do (AGT-04, AGT-05). */
function Linked({ links }: { links: AgentLinkDTO[] }) {
  const t = useTranslations("agents.linked");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = links.find((link) => link.id === chosenId) ?? links[0];
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      <section className="flex flex-col gap-3">
        <h2 className="type-heading">{t("title")}</h2>
        <ul className="flex flex-col gap-1">
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              chosen={link.id === chosen?.id}
              onChoose={() => setChosenId(link.id)}
            />
          ))}
        </ul>
      </section>
      {chosen ? <Rights key={chosen.id} link={chosen} /> : null}
    </div>
  );
}

const writes = (link: AgentLinkDTO) => link.capabilities.includes("write_screens");

function LinkRow({
  link,
  chosen,
  onChoose,
}: {
  link: AgentLinkDTO;
  chosen: boolean;
  onChoose: () => void;
}) {
  const t = useTranslations("agents");
  const { ago } = useRelativeTime();
  const say = useOutcome("agents.errors");
  const revoke = useRevokeAgentLink();
  const seen = [
    t("linked.kind", { kind: link.kind }),
    link.isOwn ? null : t("linked.of", { name: link.person.name }),
    link.lastUsedAt ? t("linked.active", { when: ago(link.lastUsedAt) }) : t("linked.never"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-surface px-2 py-2 transition-colors",
        chosen ? "bg-muted" : "hover:bg-muted/60",
      )}
    >
      <Button
        variant="ghost"
        aria-pressed={chosen}
        onClick={onChoose}
        className="h-auto min-h-12 min-w-0 flex-1 justify-start gap-3 px-0 text-left font-normal whitespace-normal hover:bg-transparent"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full" style={AGENT_MARK}>
          <Sparkle aria-hidden className="size-4 fill-current" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 break-words type-body-strong">{link.name}</span>
          <span className="type-caption text-muted-foreground">{seen}</span>
        </span>
      </Button>
      <span className="type-label text-muted-foreground">
        {writes(link) ? t("linked.canEdit") : t("linked.canView")}
      </span>
      <RowActions
        name={link.name}
        busy={revoke.isPending}
        actions={[
          {
            label: t("remove.action"),
            destructive: true,
            onSelect: () =>
              void say(revoke.mutateAsync(link.id), {
                done: t("remove.done", { name: link.name }),
              }),
            confirm: {
              title: t("remove.title", { name: link.name }),
              description: t("remove.description"),
              confirmLabel: t("remove.action"),
            },
          },
        ]}
      />
    </li>
  );
}

/**
 * What the chosen link may do, each capability a switch saved as it changes, holding at the
 * agent's next call (AGT-05); `invite` is off in a new link, its person's to turn on.
 * Another's link, seen by an owner or an admin, is read, not changed: its person changes it.
 */
function Rights({ link }: { link: AgentLinkDTO }) {
  const t = useTranslations("agents");
  const update = useUpdateAgentLink();
  const say = useOutcome("agents.errors");
  const [changing, setChanging] = useState(false);
  const toggle = (capability: AgentCapability, on: boolean) =>
    say(
      update.mutateAsync({
        id: link.id,
        input: {
          capabilities: on
            ? [...link.capabilities, capability]
            : link.capabilities.filter((held) => held !== capability),
        },
        revision: link.revision,
      }),
      { done: t("rights.saved", { name: link.name }) },
    );
  return (
    <section className="flex flex-col gap-2">
      <h2 className="type-body-strong">{t("rights.title", { name: link.name })}</h2>
      <p className="type-body text-muted-foreground">
        {t.rich("rights.scope", {
          places: () => (link.whole ? t("scope.everything") : <ScopeNames scope={link.scope} />),
        })}{" "}
        {link.isOwn ? (
          <Button
            variant="link"
            className="h-auto p-0 type-body-strong text-foreground underline"
            onClick={() => setChanging(true)}
          >
            {t("rights.change")}
          </Button>
        ) : null}{" "}
        ·{" "}
        <span>
          {link.isOwn ? t("rights.hint") : t("rights.notOwn", { name: link.person.name })}
        </span>
      </p>
      <ResponsiveDialog
        open={changing}
        onOpenChange={setChanging}
        wide
        title={t("scope.change.title", { name: link.name })}
      >
        <ScopeForm link={link} onDone={() => setChanging(false)} />
      </ResponsiveDialog>
      <ul className="flex flex-col">
        {DRAWN_CAPABILITIES.map((capability) => (
          <Capability
            key={capability}
            capability={capability}
            on={link.capabilities.includes(capability)}
            open={link.isOwn}
            onChange={(on) => void toggle(capability, on)}
          />
        ))}
      </ul>
    </section>
  );
}

function Capability({
  capability,
  on,
  open,
  onChange,
}: {
  capability: (typeof DRAWN_CAPABILITIES)[number];
  on: boolean;
  open: boolean;
  onChange: (on: boolean) => void;
}) {
  const t = useTranslations("agents");
  const id = useId();
  return (
    <li className="flex min-h-11 items-center gap-3 py-1">
      <Switch
        id={id}
        checked={on}
        disabled={!open}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-note`}
        onCheckedChange={(checked) => onChange(checked)}
      />
      <Label htmlFor={id} className="flex min-w-0 flex-col items-start gap-0">
        <span className="flex flex-wrap items-center gap-2">
          <span id={`${id}-label`} className="type-label">
            {t(`capabilities.${capability}.label`)}
          </span>
        </span>
        <span id={`${id}-note`} className="type-caption text-muted-foreground">
          {t(`capabilities.${capability}.note`)}
        </span>
      </Label>
    </li>
  );
}
