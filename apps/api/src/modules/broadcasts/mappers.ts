import { type BroadcastCopy, DEFAULT_LOCALE, LOCALES } from "@app/types";
import type {
  BroadcastCountDTO,
  BroadcastDTO,
  BroadcastRowDTO,
  BroadcastTarget,
} from "@app/types/modules/broadcasts/dto";
import { type DeliveryTally, localeOf } from "../notifications";
import type { BroadcastRow } from "./queries";

export function targetOf(row: BroadcastRow): BroadcastTarget {
  return {
    kind: row.targetKind,
    organizationId: row.targetOrganizationId,
    userId: row.targetUserId,
    segment: row.targetSegment,
    platforms: row.targetPlatforms,
    locales: [...new Set(row.targetLocales.map(localeOf))],
  };
}

/** Without the words of a language the product no longer speaks, which an older row keeps. */
function copyOf(row: BroadcastRow): BroadcastCopy {
  return Object.fromEntries(
    LOCALES.flatMap((locale) => {
      const words = row.copy[locale];
      return words ? [[locale, words]] : [];
    }),
  );
}

export function countsOf(tally: readonly DeliveryTally[]): BroadcastCountDTO[] {
  return tally.map((one) => ({ ...one }));
}

export const namedIn = (row: BroadcastRow) => [row.createdBy, row.scheduledBy, row.cancelledBy];

export function toBroadcastDTO(
  row: BroadcastRow,
  live: { recipients: number; counts: BroadcastCountDTO[] },
  labels: ReadonlyMap<string, string>,
): BroadcastDTO {
  const counted = row.totals ?? live;
  const label = (id: string | null) => (id ? (labels.get(id) ?? null) : null);
  return {
    id: row.id,
    status: row.status,
    copy: copyOf(row),
    link: row.link,
    channels: row.channels,
    target: targetOf(row),
    sendAt: row.sendAt?.toISOString() ?? null,
    created: {
      userId: row.createdBy,
      label: label(row.createdBy),
      at: row.createdAt.toISOString(),
    },
    scheduled: row.scheduledAt
      ? {
          userId: row.scheduledBy,
          label: label(row.scheduledBy),
          at: row.scheduledAt.toISOString(),
        }
      : null,
    cancelled:
      row.cancelledAt && row.cancelReason
        ? {
            userId: row.cancelledBy,
            label: label(row.cancelledBy),
            at: row.cancelledAt.toISOString(),
            reason: row.cancelReason,
          }
        : null,
    sentAt: row.sentAt?.toISOString() ?? null,
    recipients: counted.recipients,
    counts: counted.counts,
    revision: row.revision,
  };
}

export function toBroadcastRowDTO(row: BroadcastRow): BroadcastRowDTO {
  return {
    id: row.id,
    status: row.status,
    title: row.copy[DEFAULT_LOCALE]?.title ?? "",
    target: targetOf(row),
    sendAt: row.sendAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
