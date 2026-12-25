import {
  LOCALES,
  type NotificationCopy,
  type NotificationRegistry,
  type NotificationType,
  notificationType,
} from "@app/types";
import { eq, sql } from "drizzle-orm";
import { notificationDeliveries } from "../../src/db/schema";
import { drainChannel } from "../../src/modules/notifications/delivery";
import { db } from "./db";

/**
 * A type no product registry names, so the core's tests survive removing the
 * example module. The tests pass `PROBE_REGISTRY` explicitly.
 */
export const PROBE_TYPE = "probe_happened" as NotificationType;

const copy = (locale: string): NotificationCopy<{ subjectId: string; label: string }> => ({
  label: `Probe (${locale})`,
  description: `A probe's notification (${locale}).`,
  title: () => `Probe happened (${locale})`,
  body: ({ label }) => `${label} happened (${locale}).`,
});

export const PROBE = notificationType({
  category: "activity",
  channels: { in_app: "on", push: "on", email: "off" },
  params: { subjectId: "id", label: "text" },
  link: () => "/account",
  copy: Object.fromEntries(LOCALES.map((locale) => [locale, copy(locale)])) as Record<
    (typeof LOCALES)[number],
    NotificationCopy<{ subjectId: string; label: string }>
  >,
});

export const PROBE_REGISTRY: NotificationRegistry = { [PROBE_TYPE]: PROBE };

/** Cast because the probe is not a product type. */
export const probeParams = (label = "Plan") =>
  ({ subjectId: "00000000-0000-4000-8000-000000000001", label }) as never;

/** A security notice: its email is mandatory, ignores quiet hours, and no choice or complaint turns it off. */
export const NOTICE_TYPE = "notice_sent" as NotificationType;

const noticeCopy = (locale: string): NotificationCopy<{ label: string }> => ({
  label: `Notice (${locale})`,
  description: `A notice (${locale}).`,
  title: () => `Notice (${locale})`,
  body: ({ label }) => `${label} (${locale}).`,
});

export const NOTICE = notificationType({
  category: "account",
  channels: { in_app: "on", email: "on" },
  mandatory: ["email"],
  urgent: true,
  params: { label: "text" },
  link: () => "/account",
  copy: Object.fromEntries(LOCALES.map((locale) => [locale, noticeCopy(locale)])) as Record<
    (typeof LOCALES)[number],
    NotificationCopy<{ label: string }>
  >,
});

export const EMAIL_REGISTRY: NotificationRegistry = { ...PROBE_REGISTRY, [NOTICE_TYPE]: NOTICE };

export const noticeParams = (label = "Sign-in") => ({ label }) as never;

/** A sleep advances it at once and is recorded, so a wait is proven without the wall clock. */
export function fakeClock(start = Date.UTC(2026, 0, 15, 10, 0, 0)) {
  let at = start;
  const slept: number[] = [];
  return {
    slept,
    now: () => at,
    sleep: async (ms: number) => {
      slept.push(ms);
      at += ms;
    },
  };
}

type DrainOptions = Parameters<typeof drainChannel>[1];

/** Runs every channel's drain to its end, as its wake job does. */
export async function drainAll(options: DrainOptions): Promise<void> {
  await drainChannel("email", options);
  await drainChannel("push", options);
}

/** Makes every waiting delivery due by the database's clock, which the drain reads. */
export async function makeDue(): Promise<void> {
  await db
    .update(notificationDeliveries)
    .set({ dueAt: sql`now() - interval '1 millisecond'` })
    .where(eq(notificationDeliveries.status, "pending"));
}
