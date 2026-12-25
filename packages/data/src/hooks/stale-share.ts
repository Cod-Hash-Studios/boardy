import type { AuditSubject, ChangedBoard } from "@app/types";

/** What a change leaves stale: of the board it reached, or of the whole organization. */
export type StaleKeys = (organizationId: string, board?: ChangedBoard) => (readonly unknown[])[];

/** A module's share of `REALTIME_STALE`. */
export type StaleShare = Partial<Record<AuditSubject, StaleKeys>>;
