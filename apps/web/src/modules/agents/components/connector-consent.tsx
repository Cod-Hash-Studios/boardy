"use client";

import { useConnectorClient, useGrantConnector } from "@app/data/modules/agents/hooks";
import { isConnectorRedirect, readConnectorClient } from "@app/types/modules/agents/connector";
import { Unplug } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { NothingToShow, QueryState } from "@/components/query-state";
import { useOutcome } from "@/hooks/use-outcome";
import { CreateLinkForm } from "./agent-link-form";

/** What a connector's client put in the address it sent its person to (RFC 6749 §4.1.1). */
export interface ConnectorRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | undefined;
  /** Whether it asks what this server gives: a code, its challenge an S256. */
  supported: boolean;
}

/**
 * The page a connector's client sends its person to (AGT-03): who asks, where the browser goes
 * back to, and the link the person makes for it, as they make any link. Agreed to, the browser
 * leaves for the client's own address with its code; refused, with the refusal. A request that
 * names no client of ours, or an address the client did not register, says so and leaves nowhere:
 * the API has checked both before a name, a button or a way back is shown.
 */
export function ConnectorConsent({
  request,
  within,
  leave = (address) => window.location.assign(address),
}: {
  request: ConnectorRequest;
  /** Sets the form in the organization its link opens, the page's to say (`organizations`). */
  within: (form: ReactNode) => ReactNode;
  /** Leaves the app for the client's address; the browser's own navigation unless a test's. */
  leave?: (address: string) => void;
}) {
  const t = useTranslations("agents.consent");
  const grant = useGrantConnector();
  const say = useOutcome("agents.errors");
  const [used, setUsed] = useState(false);
  // What the address alone tells is refused with no request; the rest is the API's to say.
  const formed =
    request.supported &&
    isConnectorRedirect(request.redirectUri) &&
    readConnectorClient(request.clientId)?.redirectUris.includes(request.redirectUri) === true;
  const client = useConnectorClient(
    { clientId: request.clientId, redirectUri: request.redirectUri },
    formed,
  );
  const invalid = {
    icon: Unplug,
    title: t("invalid.title"),
    description: used ? t("used") : t("invalid.description"),
  };
  if (!formed || used) return <NothingToShow {...invalid} />;
  const back = new URL(request.redirectUri);
  const refuse = () => {
    back.searchParams.set("error", "access_denied");
    if (request.state !== undefined) back.searchParams.set("state", request.state);
    leave(back.href);
  };
  return (
    <QueryState
      query={client}
      skeleton="h-64 w-full"
      error={t("loadError")}
      empty={{ when: (asked) => asked === null, ...invalid }}
    >
      {(asked) =>
        asked && (
          <div className="flex flex-col gap-(--spacing-section) rounded-surface bg-card p-(--spacing-card) shadow-raised">
            <header className="flex flex-col gap-2">
              <h1 className="type-title">{t("title", { client: asked.name })}</h1>
              <p className="type-body text-muted-foreground">
                {t("description", { client: asked.name })}
              </p>
              <p className="type-body-strong">{t("back", { host: back.host })}</p>
            </header>
            {within(
              <CreateLinkForm
                kind="connector"
                onMade={() => {}}
                agree={{
                  name: t("defaultName", { client: asked.name }),
                  label: t("submit"),
                  refuse: { label: t("refuse"), act: refuse },
                  send: async (choices, form) => {
                    const agreed = await say(
                      grant.mutateAsync({
                        clientId: request.clientId,
                        redirectUri: request.redirectUri,
                        codeChallenge: request.codeChallenge,
                        ...(request.state === undefined ? {} : { state: request.state }),
                        ...choices,
                      }),
                      { form },
                    );
                    if (!agreed) return;
                    // Answered once: a replay of the same agreement holds no code to leave with.
                    if (agreed.value.redirectTo) leave(agreed.value.redirectTo);
                    else setUsed(true);
                  },
                }}
              />,
            )}
          </div>
        )
      }
    </QueryState>
  );
}
