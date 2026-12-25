/**
 * Whose access a reader answers for, and narrowed by which scope: a person's own (`scope` null)
 * or their agent link's. Below every module, since `realtime`'s
 * audience and `projects`' figures take one. Made by `auth`'s `reachOf(caller)` for a caller and by
 * `personReach()` for a job alone, so no reader forgets a scope.
 */

/** The projects and boards a link is opened on, as the agent door read them for this call. */
export interface AgentScope {
  /**
   * Opened on everything its person reaches, what is made later included (AGT-10): the sets below
   * are then empty, and the link's reach is its person's own.
   */
  readonly whole: boolean;
  readonly projectIds: ReadonlySet<string>;
  readonly boardIds: ReadonlySet<string>;
  /** The projects of `boardIds`: seen, never opened (§2.5). */
  readonly projectsOfBoards: ReadonlySet<string>;
}

declare const REACHED: unique symbol;

export type Reach = {
  readonly personId: string;
  readonly scope: AgentScope | null;
} & { readonly [REACHED]: true };

/** Whether a link is opened on a project itself, as creating in it or copying to it asks. */
export function opensProject(scope: AgentScope, projectId: string): boolean {
  return scope.whole || scope.projectIds.has(projectId);
}

/** A person's whole reach, no link's scope: a job's, which answers for the person themselves. */
export function personReach(personId: string): Reach {
  return { personId, scope: null } as Reach;
}

/** A caller's reach, an agent's narrowed by its link's scope: `auth`'s `reachOf()` alone. */
export function callerReach(personId: string, scope: AgentScope | null): Reach {
  return { personId, scope } as Reach;
}
