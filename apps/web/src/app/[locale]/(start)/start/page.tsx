import { Sparkle } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { CopyBox } from "@/components/copy-box";
import { LIBRARY } from "@/components/references/library";
import { picturesOf } from "@/components/references/picture";
import { InOrganization } from "@/components/shown-organization";
import { DESKTOP_RELEASE, desktopPackages } from "@/config/desktop-release";
import { redirect } from "@/i18n/navigation";
import { getServerLanding, getServerLibrary, getServerStart } from "@/lib/auth/session";
import { hostsAgents } from "@/lib/push/config";
import { AgentMark } from "@/modules/agents/components/agent-mark";
import { ConnectAccount } from "@/modules/agents/components/connect-account";
import { FieldMarks } from "@/modules/agents/components/field-marks";
import { PlugAgent } from "@/modules/hosted/components/plug-agent";
import { Start } from "@/modules/start/components/start";
import { TakeWish } from "@/modules/start/components/take-wish";
import { SIGN_IN } from "@/modules/start/lib/bridge";
import { inTheApp, systemOf } from "@/modules/start/lib/system";
import { wallOf } from "@/modules/start/lib/wall";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "start.references" });
  return { title: t("title") };
}

/**
 * The start where the person left it (STA-14). What they wrote on the landing since begins another:
 * here for who has an organization (STA-25), on the first page for who has none (STA-24).
 */
export default async function StartPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const [start, requestHeaders, isHosting, t] = await Promise.all([
    getServerStart(),
    headers(),
    hostsAgents(),
    getTranslations({ locale, namespace: "start.agent" }),
  ]);
  if (!start) {
    const landing = await getServerLanding();
    if (landing?.kind === "organization" && landing.id)
      return (
        <InOrganization id={landing.id}>
          <TakeWish />
        </InOrganization>
      );
    redirect({ href: landing?.kind === "onboarding" ? "/onboarding" : "/dashboard", locale });
    return null;
  }
  const userAgent = requestHeaders.get("user-agent") ?? "";
  // STA-26: the real ones, the nearest to their words first; our own pictures where there are none.
  const [near, all] = await Promise.all([
    getServerLibrary(start.organizationId, { words: start.words }),
    getServerLibrary(start.organizationId, {}),
  ]);
  const cards = wallOf(near, all, start.references);
  const library = cards.length > 0 ? picturesOf(cards) : LIBRARY;
  const inApp = inTheApp(userAgent);
  const hosted = isHosting && !inApp;
  const claude = <AgentMark name="claude" />;
  const openai = <AgentMark name="openai" />;
  const command = (value: string) => (
    <CopyBox label={t("signInCommand")} value={value} className="mt-1" />
  );
  return (
    <InOrganization id={start.organizationId}>
      <TakeWish>
        <Start
          start={start}
          inApp={inApp}
          // Its maker's mark names no feature of ours: ours stands for the agent we host.
          hostedMark={hosted ? <Sparkle className="fill-current" /> : null}
          system={systemOf(userAgent)}
          library={library}
          fieldMarks={<FieldMarks />}
          agentMarks={{
            "claude-code": claude,
            "anthropic-key": claude,
            codex: openai,
            "openai-key": openai,
          }}
          connect={<ConnectAccount />}
          signIn={{
            "claude-code": hosted ? (
              <PlugAgent scene className="mt-6 mb-4" />
            ) : (
              command(SIGN_IN["claude-code"])
            ),
            codex: command(SIGN_IN.codex),
          }}
          packages={desktopPackages(DESKTOP_RELEASE.mac).mac}
        />
      </TakeWish>
    </InOrganization>
  );
}
