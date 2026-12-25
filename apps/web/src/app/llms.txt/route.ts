import { DEFAULT_LOCALE, LOCALES } from "@app/types";
import { getTranslations } from "next-intl/server";
import { publicEnv } from "@/config/env.public";
import { PUBLIC_PAGES } from "@/i18n/public-pages";
import { pageUrl } from "@/lib/seo";

/** The public site in Markdown for language models (llmstxt.org, a proposal, not a standard). */
export async function GET(): Promise<Response> {
  const app = publicEnv.appName;
  const meta = await getTranslations({ locale: DEFAULT_LOCALE, namespace: "meta" });
  const lines = [`# ${app}`, "", `> ${meta("description", { app })}`];
  for (const locale of LOCALES) {
    const common = await getTranslations({ locale, namespace: "common" });
    lines.push("", `## ${common(`locale.${locale}`)}`, "");
    for (const page of PUBLIC_PAGES) {
      const t = await getTranslations({ locale, namespace: page.meta });
      lines.push(
        `- [${t("title", { app })}](${pageUrl(page, locale)}): ${t("description", { app })}`,
      );
    }
  }
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
