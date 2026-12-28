import type { UrlParam } from "@app/data/params";
import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { OpenInApp } from "@/components/open-in-app";
import { publicEnv } from "@/config/env.public";
import { openedPath } from "@/lib/desktop-pages";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<Record<string, UrlParam>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.desktopApp" });
  return { title: t("opening", { app: publicEnv.appName }) };
}

/** A board's prototype opened in the desktop app (docs/desktop.md, "Links"): it reads nothing, so it says nothing of it. */
export default async function OpenPlayPage({ params, searchParams }: Props) {
  const { locale, boardId } = await params;
  const to = hasLocale(LOCALES, locale) ? locale : DEFAULT_LOCALE;
  return <OpenInApp path={openedPath(to, "/boards/[boardId]/play", boardId, await searchParams)} />;
}
