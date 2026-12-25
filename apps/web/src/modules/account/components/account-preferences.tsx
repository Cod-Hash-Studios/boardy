"use client";

import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { SchemePicker } from "@/components/scheme-picker";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { buttonVariants } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { publicEnv } from "@/config/env.public";
import { useOutcome } from "@/hooks/use-outcome";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useDesktopApp } from "@/stores/desktop-app";
import { useWelcome } from "@/stores/welcome";
import { useUpdateLocale } from "../hooks";
import { PresetPicker } from "./preset-picker";

/** How the app shows itself to the person: the scheme, the theme's preset and the language. */
export function AccountPreferences() {
  const t = useTranslations("account.preferences");
  const say = useOutcome();
  const update = useUpdateLocale();
  const { opens, setOpens } = useDesktopApp();

  return (
    <Page>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="flex flex-col gap-(--spacing-section)">
        <SettingsGroup title={t("appearance")}>
          <SettingRow id="scheme" label={t("scheme")} help={t("schemeHelp")}>
            <SchemePicker labelledBy="scheme" />
          </SettingRow>
          <SettingRow id="preset" label={t("preset")} help={t("presetHelp")}>
            <PresetPicker labelledBy="preset" />
          </SettingRow>
        </SettingsGroup>
        <SettingsGroup title={t("language")}>
          <SettingRow id="language" label={t("language")} help={t("languageHelp")}>
            <LocaleSwitcher
              labelledBy="language"
              // Saves the account's language for its emails. On a refusal the page keeps its language.
              onChange={async (locale) => (await say(update.mutateAsync(locale))) !== null}
            />
          </SettingRow>
        </SettingsGroup>
        {/* Only where the app was signed in from this browser: elsewhere there is nothing to open. */}
        {opens === null ? null : (
          <SettingsGroup title={t("desktopApp")}>
            <SettingRow
              id="desktop-links"
              label={t("desktopLinks")}
              help={t("desktopLinksHelp", { app: publicEnv.appName })}
            >
              <Switch
                aria-labelledby="desktop-links"
                checked={opens}
                onCheckedChange={(checked) => setOpens(checked)}
              />
            </SettingRow>
          </SettingsGroup>
        )}
        {/* ONB-09: the welcome once more, for who wants to see it again: quiet, at the page's foot. */}
        <Link
          href="/dashboard"
          onClick={() => useWelcome.getState().invite()}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "-ms-3 self-start text-muted-foreground",
          )}
        >
          {t("replayWelcome")}
        </Link>
      </div>
    </Page>
  );
}
