/**
 * The second segment of a tenant's key. An object, since TanStack matches those partially: the
 * organization's alone matches every key of it, and with a board that board's, whatever it reads.
 * A tenant-scoped key requires the organization, since no response says which one it holds: without
 * it a switch would serve the previous organization's rows from cache.
 *
 * The cost is that a narrow key matches wider ones in `findAll`, hence `exact: true` in `optimistic.ts`.
 */
export const within = (
  organizationId: string,
  boardId?: string,
): { readonly organizationId: string; readonly boardId?: string } =>
  boardId === undefined ? { organizationId } : { organizationId, boardId };
