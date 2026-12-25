import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ClosedLink } from "../../_components/closed-link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.closedLink");
  return { title: t("project") };
}

export default function ProjectNotFound() {
  return <ClosedLink kind="project" shell />;
}
