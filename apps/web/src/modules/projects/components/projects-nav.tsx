"use client";

import { useProjects } from "@app/data/modules/projects/hooks";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AheadLink } from "@/components/ahead-link";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { ProjectLogo } from "./project-logo";

/** Loaded as it first opens: the sidebar is on every page, the dialog's form on none of them. */
const ProjectDialog = dynamic(() => import("./project-dialog").then((m) => m.ProjectDialog), {
  ssr: false,
});

/** The first folders, whose pages are asked for ahead: past them, only the one pointed at. */
const SOON = 12;

/** The sidebar's projects, each with its boards' count, and "New folder" for who may make one. */
export function ProjectsNav({ canCreate }: { canCreate: boolean }) {
  const t = useTranslations("projects");
  const projects = useProjects();
  // `usePathname()` answers the route's template under localized pathnames: the parameter names it.
  const projectId = useParams<{ projectId?: string }>()?.projectId;
  const { state, isMobile } = useSidebar();
  const narrow = state === "collapsed" && !isMobile;
  const shown = projects.data ?? [];
  const [creating, setCreating] = useState(false);
  // Kept once opened, so it closes with its own motion.
  const [opened, setOpened] = useState(false);
  return (
    <SidebarGroup className="min-h-0 flex-1 px-0">
      <SidebarGroupLabel className="px-5">{t("list")}</SidebarGroupLabel>
      {/* The folders alone scroll: what stands over them stays at hand. */}
      <SidebarMenu className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pb-2 scroll-blur">
        {shown.map((project, at) => {
          const current = projectId === project.id ? "page" : undefined;
          return (
            <SidebarMenuItem key={project.id}>
              <SidebarMenuButton
                asChild
                isActive={current !== undefined}
                tooltip={narrow ? project.name : undefined}
              >
                <AheadLink
                  soon={at < SOON}
                  href={{ pathname: "/projects/[projectId]", params: { projectId: project.id } }}
                  aria-current={current}
                >
                  <ProjectLogo logo={project.logo} name={project.name} className="size-5" />
                  <span className="flex-1 truncate">{project.name}</span>
                  {project.figures.boards > 0 ? (
                    <span className="text-muted-foreground tabular-nums group-data-active/menu-button:text-sidebar-primary-foreground">
                      {project.figures.boards}
                    </span>
                  ) : null}
                </AheadLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
        {canCreate ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={() => {
                setOpened(true);
                setCreating(true);
              }}
              tooltip={narrow ? t("newProject") : undefined}
            >
              <Plus />
              <span>{t("newProject")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ) : null}
      </SidebarMenu>
      {opened ? <ProjectDialog open={creating} onOpenChange={setCreating} /> : null}
    </SidebarGroup>
  );
}
