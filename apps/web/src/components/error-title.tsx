"use client";

import { useTranslations } from "next-intl";
import { publicEnv } from "@/config/env.public";

/** An error boundary can leave the head with no title. React 19 hoists this `<title>` into the head. */
export function ErrorTitle() {
  const t = useTranslations("common");
  return <title>{`${t("error")} · ${publicEnv.appName}`}</title>;
}
