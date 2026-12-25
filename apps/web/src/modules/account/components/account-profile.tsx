"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { useTranslations } from "next-intl";
import { FlashToast } from "@/components/flash-toast";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { SettingsSkeleton } from "@/components/skeletons";
import { useFormatter } from "@/hooks/use-formatter";
import { AccountEmailForm } from "./account-email-form";
import { AccountNameForm } from "./account-name-form";
import { DeleteAccountButton } from "./delete-account-button";

/** The settings' profile: who the person is, how they sign in, and the account's deletion. */
export function AccountProfile() {
  const t = useTranslations("account");
  const format = useFormatter();
  const me = useMe();

  return (
    <Page>
      <FlashToast />
      <PageHeader title={t("profile")} description={t("profileDescription")} />
      <QueryState
        query={me}
        skeleton={<SettingsSkeleton groups={2} rows={2} />}
        error={t("loadError")}
      >
        {(user) => (
          <div className="flex flex-col gap-(--spacing-section)">
            <SettingsGroup
              title={t("identity")}
              action={
                <p className="type-caption text-muted-foreground">
                  {t("memberSince", {
                    date: format.dateTime(new Date(user.createdAt), { dateStyle: "long" }),
                  })}
                </p>
              }
            >
              <AccountNameForm user={user} />
              <AccountEmailForm user={user} />
            </SettingsGroup>
            <SettingsGroup title={t("dangerZone")}>
              <SettingRow
                id="delete-account"
                label={t("deleteAccount")}
                help={t("deleteDescription")}
              >
                <DeleteAccountButton />
              </SettingRow>
            </SettingsGroup>
          </div>
        )}
      </QueryState>
    </Page>
  );
}
