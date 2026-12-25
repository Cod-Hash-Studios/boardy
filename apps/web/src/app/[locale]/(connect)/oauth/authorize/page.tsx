import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ConnectAgent } from "./_components/connect-agent";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "agents.consent" });
  return { title: t("pageTitle") };
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * OAuth's authorization endpoint for the connector (AGT-03), the address the API's metadata names:
 * a client sends its person here with what it asks, and the person agrees, or not.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const asked = await searchParams;
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-(--spacing-page) py-10"
    >
      <ConnectAgent
        request={{
          clientId: one(asked.client_id) ?? "",
          redirectUri: one(asked.redirect_uri) ?? "",
          codeChallenge: one(asked.code_challenge) ?? "",
          state: one(asked.state),
          supported:
            one(asked.response_type) === "code" && one(asked.code_challenge_method) === "S256",
        }}
      />
    </main>
  );
}
