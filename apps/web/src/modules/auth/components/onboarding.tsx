"use client";

import { useFinishOnboarding, useOnboarding } from "@app/data/modules/access/hooks";
import { LIMITS } from "@app/types";
import type { LandingDTO, OnboardingDTO } from "@app/types/modules/access/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { QueryState } from "@/components/query-state";
import { Input } from "@/components/ui/input";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/auth/client";
import { useWelcome } from "@/stores/welcome";
import { AuthCard } from "./auth-card";

type Values = { name: string; organizationName: string };

/**
 * The onboarding's one page (ONB-01 to ONB-08): its form is read from the account by the API, never
 * from the link, and nothing is written before its button.
 */
export function Onboarding({
  invitationId,
  load = (path) => window.location.assign(path),
}: {
  invitationId?: string;
  /** Loads the landing as a whole document: a test records it instead. */
  load?: (path: string) => void;
}) {
  const t = useTranslations("auth.onboarding");
  const onboarding = useOnboarding(invitationId);
  return (
    <QueryState query={onboarding} skeleton="h-96 w-full" error={t("loadError")}>
      {(loaded) => <OnboardingForm onboarding={loaded} invitationId={invitationId} load={load} />}
    </QueryState>
  );
}

function OnboardingForm({
  onboarding,
  invitationId,
  load,
}: {
  onboarding: OnboardingDTO;
  invitationId?: string;
  load: (path: string) => void;
}) {
  const t = useTranslations("auth.onboarding");
  const router = useRouter();
  const locale = useAppLocale();
  const queryClient = useQueryClient();
  const say = useOutcome();
  const finish = useFinishOnboarding();
  const maker = onboarding.form === "maker";
  const length = t("nameLength");
  const name = z.string().trim().min(LIMITS.personNameMin, length).max(LIMITS.personName, length);
  const schema = z.object({
    name,
    organizationName: maker
      ? z
          .string()
          .trim()
          .min(LIMITS.organizationNameMin, length)
          .max(LIMITS.organizationName, length)
      : z.string(),
  });
  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    // ONB-04: the provider's name, which the person may change.
    defaultValues: { name: onboarding.name, organizationName: "" },
  });

  function go(landing: LandingDTO) {
    const href: Parameters<typeof getPathname>[0]["href"] =
      landing.kind === "invitation" && landing.id
        ? { pathname: "/invitations/[id]", params: { id: landing.id } }
        : landing.kind === "nothing-open"
          ? "/nothing-open"
          : "/dashboard";
    // A whole document, not the router: a page prefetched while the onboarding still stood before
    // every page keeps, in the client's cache, its layout sending back here, and a client
    // navigation to it went back and forth between the two until a reload (14/12/2026).
    load(getPathname({ href, locale }));
  }

  async function onSubmit(values: Values) {
    const done = await say(
      finish.mutateAsync({
        name: values.name,
        ...(maker ? { organizationName: values.organizationName } : {}),
        ...(invitationId ? { invitationId } : {}),
      }),
      { form },
    );
    if (!done) return;
    // ONB-09: the welcome is owed from here on, wherever the person lands first.
    useWelcome.getState().invite();
    go(done.value);
  }

  const heading = headingOf(onboarding, t);
  return (
    <>
      <AuthCard>
        <header className="flex flex-col gap-2">
          <h1 className="type-display">{heading.title}</h1>
          <p className="type-body text-muted-foreground">{heading.subtitle}</p>
        </header>
        <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-5">
          <FormField control={form.control} name="name" label={t("name")}>
            {(field, props) => (
              <Input {...field} {...props} autoComplete="name" placeholder={t("namePlaceholder")} />
            )}
          </FormField>
          {maker && (
            <FormField
              control={form.control}
              name="organizationName"
              label={t("maker.organization")}
              description={t("maker.organizationHint")}
            >
              {(field, props) => (
                <Input
                  {...field}
                  {...props}
                  autoComplete="organization"
                  placeholder={t("maker.organizationPlaceholder")}
                />
              )}
            </FormField>
          )}
          <FormSubmit className="w-full">{heading.submit}</FormSubmit>
        </Form>
      </AuthCard>
      <div className="flex w-full max-w-sm flex-col items-center gap-1 text-center type-body text-muted-foreground">
        <p className="w-full truncate">{t("signedInAs", { email: onboarding.email })}</p>
        <button
          type="button"
          className="type-body-strong underline-offset-4 hover:underline"
          onClick={async () => {
            // ONB-07: nothing written, back to the sign-in page.
            await signOut(queryClient);
            router.push("/login");
          }}
        >
          {t("notYou")}
        </button>
      </div>
    </>
  );
}

function headingOf(
  onboarding: OnboardingDTO,
  t: ReturnType<typeof useTranslations<"auth.onboarding">>,
): { title: string; subtitle: string; submit: string } {
  if (onboarding.form === "share" && onboarding.share) {
    const { by, target, access } = onboarding.share;
    return {
      title: t("share.title", { by, kind: target.kind, name: target.name }),
      subtitle: t("share.access", { access }),
      submit: t("share.submit", { name: target.name }),
    };
  }
  if (onboarding.form === "invitation" && onboarding.invitation) {
    const { by, organization } = onboarding.invitation;
    return {
      title: t("invitation.title", { by, organization }),
      subtitle: t("invitation.subtitle"),
      submit: t("invitation.submit"),
    };
  }
  if (onboarding.form === "name") {
    // Someone who belongs somewhere already, or whose shared item went: a name alone (ONB-08).
    return {
      title: t("maker.title"),
      subtitle: t("invitation.subtitle"),
      submit: t("maker.submit"),
    };
  }
  return { title: t("maker.title"), subtitle: t("maker.subtitle"), submit: t("maker.submit") };
}
