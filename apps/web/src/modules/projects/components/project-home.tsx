"use client";

import { useShares, useWithdrawShare } from "@app/data/modules/access/hooks";
import { useArchiveProject, useProject, useUpdateProject } from "@app/data/modules/projects/hooks";
import { useMe } from "@app/data/modules/users/hooks";
import type { Access, TargetKind } from "@app/types/modules/access/enums";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import { may } from "@app/utils/permissions";
import { Settings2, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { RowActions } from "@/components/data-table/row-actions";
import { Page } from "@/components/page";
import { QueryState } from "@/components/query-state";
import { ProjectSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { ProjectLogo } from "./project-logo";

/** Loaded as the logo is first clicked. */
const ProjectDialog = dynamic(() => import("./project-dialog").then((m) => m.ProjectDialog), {
  ssr: false,
});

/** What the share sheet the page composes is given (`access`' `ShareDialog`). */
export interface ShareSheet {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: { kind: TargetKind; id: string; name: string };
  mine: Access;
  canInvite: boolean;
}

/**
 * What `boards` brings to the project's home: its grid, and for the header its search, before
 * "Partager", and its creation, the page's first action, after; `scope` wraps them all in what
 * they share.
 */
export interface BoardsParts {
  scope: (page: ReactNode) => ReactNode;
  search: ReactNode;
  create: ReactNode;
  grid: ReactNode;
}

interface HomeProps {
  /** The caller's role in the organization, for `may()`; `undefined` while it loads. */
  memberRole: string | undefined;
  /** The share sheet, which another module draws. */
  share: (sheet: ShareSheet) => ReactNode;
  /** The project's boards, which `boards` draws. */
  boards: (project: { id: string; canEdit: boolean }) => BoardsParts;
}

/** A project's home (`HOME · Project · Main`): its logo, its name, its figures, and its boards. */
export function ProjectHome({ projectId, ...props }: HomeProps & { projectId: string }) {
  const t = useTranslations("projects");
  const project = useProject(projectId);
  // The page's margin holds its skeleton and its failure too, not its content alone.
  return (
    <Page width="wide">
      <QueryState query={project} skeleton={<ProjectSkeleton />} error={t("loadError")}>
        {(loaded) => <Home project={loaded} {...props} />}
      </QueryState>
    </Page>
  );
}

function Home({ project, memberRole: role, share, boards }: HomeProps & { project: ProjectDTO }) {
  const t = useTranslations("projects");
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Each sheet is loaded as it first opens, then kept, so it closes with its own motion.
  const [opened, setOpened] = useState({ editing: false, sharing: false });
  const canEdit = project.myAccess === "edit";
  // SHR-07: someone from outside never brings others into the organization's project.
  const canShare = project.myAccess !== null && role !== "guest";
  const openSettings = () => {
    setOpened((was) => ({ ...was, editing: true }));
    setEditing(true);
  };
  const parts = boards({ id: project.id, canEdit });
  return parts.scope(
    <>
      <header className="flex flex-wrap items-center gap-3 py-(--spacing-section)">
        {/* Its logo keeps to its name's side, however long the name: the actions wrap, not it. */}
        <div className="flex min-w-0 flex-1 basis-80 items-center gap-3">
          {canEdit ? (
            <Hint label={t("changeLogo", { name: project.name })} side="bottom">
              <button
                type="button"
                onClick={openSettings}
                className="group/logo shrink-0 rounded-surface outline-none focus-visible:focus-ring focus-visible:ring-ring"
              >
                <ProjectLogo logo={project.logo} name={project.name} editable className="size-14" />
              </button>
            </Hint>
          ) : (
            <ProjectLogo logo={project.logo} name={project.name} className="size-14 shrink-0" />
          )}
          <div className="flex min-w-0 flex-col gap-1">
            {canEdit ? (
              <ProjectName project={project} />
            ) : (
              <h1 className="line-clamp-2 type-display text-balance">{project.name}</h1>
            )}
            <p className="type-body text-muted-foreground">{t("figures", project.figures)}</p>
          </div>
        </div>
        {parts.search}
        {canShare ? (
          <Button
            variant="secondary"
            onClick={() => {
              setOpened((was) => ({ ...was, sharing: true }));
              setSharing(true);
            }}
          >
            {t("share")}
          </Button>
        ) : null}
        {parts.create}
        <ProjectActions
          project={project}
          onSettings={canEdit ? openSettings : undefined}
          canDelete={canEdit && may("createProject", role)}
          guest={role === "guest"}
        />
      </header>
      {parts.grid}
      {canEdit && opened.editing ? (
        <ProjectDialog open={editing} onOpenChange={setEditing} project={project} />
      ) : null}
      {project.myAccess !== null && canShare && opened.sharing
        ? share({
            open: sharing,
            onOpenChange: setSharing,
            target: { kind: "project", id: project.id, name: project.name },
            mine: project.myAccess,
            canInvite: canEdit && may("share", role),
          })
        : null}
    </>,
  );
}

/** Focuses the name's field as it mounts, its text selected: typing replaces it. */
const takeFocus = (field: HTMLInputElement | null) => {
  field?.focus();
  field?.select();
};

/**
 * The project's name, changed where it is read: a click turns the title into its field, Entrée or
 * leaving the field saves, Échap gives up. The whole of the project's settings is in its menu.
 */
function ProjectName({ project }: { project: ProjectDTO }) {
  const t = useTranslations("projects");
  const update = useUpdateProject();
  const say = useOutcome();
  const [draft, setDraft] = useState<string | null>(null);
  const givenUp = useRef(false);
  // The name typed, until the project read again carries it.
  const shown = update.isPending ? update.variables.input.name : project.name;

  function save() {
    const name = (draft ?? "").trim();
    setDraft(null);
    if (givenUp.current || name === project.name || name.length < PROJECT_LIMITS.nameMin) return;
    void say(
      update.mutateAsync({
        id: project.id,
        input: { name },
        revision: project.revision,
      }),
    );
  }

  if (draft === null)
    return (
      <h1 className="flex min-w-0 type-display">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => {
                  givenUp.current = false;
                  setDraft(project.name);
                }}
                className="-mx-2 line-clamp-2 min-w-0 rounded-control px-2 text-start text-balance transition-colors duration-(--duration-fast) outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring"
              />
            }
          >
            {shown}
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("rename")}</TooltipContent>
        </Tooltip>
      </h1>
    );
  return (
    <Input
      ref={takeFocus}
      aria-label={t("nameLabel")}
      value={draft}
      maxLength={PROJECT_LIMITS.name}
      autoComplete="off"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Escape") givenUp.current = true;
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
      className="-mx-2 h-auto px-2 type-display md:type-display"
    />
  );
}

/**
 * The project's menu: its settings for who may edit it and its deletion for who may make projects;
 * leaving, for a guest the project is shared with (SHR-09).
 */
function ProjectActions({
  project,
  onSettings,
  canDelete,
  guest,
}: {
  project: ProjectDTO;
  /** Opens the project's dialog; absent for who may not edit it. */
  onSettings: (() => void) | undefined;
  canDelete: boolean;
  guest: boolean;
}) {
  const t = useTranslations("projects");
  const archive = useArchiveProject();
  const router = useRouter();
  const say = useOutcome();
  const leave = useLeave(project, guest && !canDelete);
  const settings = onSettings
    ? [{ label: t("settings"), icon: Settings2, onSelect: onSettings }]
    : [];
  if (!canDelete && !leave && settings.length > 0)
    return <RowActions name={project.name} busy={false} actions={settings} />;
  if (canDelete) {
    return (
      <RowActions
        name={project.name}
        busy={archive.isPending}
        actions={[
          ...settings,
          {
            label: t("delete"),
            icon: Trash2,
            destructive: true,
            onSelect: async () => {
              const done = await say(archive.mutateAsync(project.id), {
                done: t("deleted", { name: project.name }),
              });
              if (done) router.push("/dashboard");
            },
            confirm: {
              title: t("deleteTitle", { name: project.name }),
              description: t("deleteDescription"),
              confirmLabel: t("delete"),
            },
          },
        ]}
      />
    );
  }
  return leave ? (
    <RowActions name={project.name} busy={leave.busy} actions={[leave.action]} />
  ) : null;
}

/** A guest's own share on the project, which they may end (SHR-09); none for a member. */
function useLeave(project: ProjectDTO, asked: boolean) {
  const t = useTranslations("access.share");
  const { data: me } = useMe();
  const shares = useShares("project", project.id, { enabled: asked });
  const withdraw = useWithdrawShare();
  const router = useRouter();
  const say = useOutcome();
  const own =
    asked && project.myAccess !== null
      ? shares.data?.guests.find((share) => share.person.email === me?.email)
      : undefined;
  if (!own) return null;
  return {
    busy: withdraw.isPending,
    action: {
      label: t("leave"),
      destructive: true,
      onSelect: async () => {
        const done = await say(withdraw.mutateAsync(own.id), {
          done: t("left", { name: project.name }),
        });
        if (done) router.push("/dashboard");
      },
      confirm: {
        title: t("leaveTitle", { name: project.name }),
        description: t("leaveDescription"),
        confirmLabel: t("leave"),
      },
    },
  };
}
