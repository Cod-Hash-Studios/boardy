"use client";

import { useTranslations } from "next-intl";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { SchemePicker } from "@/components/scheme-picker";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { buttonVariants } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { publicEnv } from "@/config/env.public";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useDesktopApp } from "@/stores/desktop-app";
import { useWelcome } from "@/stores/welcome";
import { PresetPicker } from "./preset-picker";

/** How the app shows itself to the person: the scheme and the theme's preset. */
export function AccountPreferences() {
  const t = useTranslations("account.preferences");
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
