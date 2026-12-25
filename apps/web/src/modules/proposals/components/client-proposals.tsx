import { ApiRequestError } from "@app/data/api-client";
import { useSendOpinion } from "@app/data/modules/proposals/hooks";
import type { ClientProposalsDTO } from "@app/types/modules/proposals/dto";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { MessageSquareHeart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { LiveRegion } from "@/components/live-region";
import { NothingToShow } from "@/components/query-state";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAddressRefresh } from "@/hooks/use-address-refresh";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useValidationMessages } from "@/lib/validation";
import type { Frame, Framed } from "./board-proposals";
import { whenNear } from "./near";
import { Page } from "./pages";

type ClientPlace = ClientProposalsDTO["places"][number];
type Shown = ClientPlace["proposals"][number];

/**
 * PRP-19, PRP-20: what a client sees of the proposals, a phone first: each large, one to choose and
 * why. Its pages' addresses end, so the server is asked again before they do.
 */
export function ClientProposals({
  shown,
  token,
  frame: drawn,
}: {
  shown: ClientProposalsDTO;
  token: string;
  frame: Frame;
}) {
  const t = useTranslations("proposals.client");
  useAddressRefresh();
  const frame = whenNear(drawn);
  const open = shown.places.some((place) => place.proposals.length > 0);
  return (
    <div className="flex flex-col gap-10 pt-8">
      {open ? (
        <header className="flex flex-col gap-1">
          <h1 className="type-title">{t("title")}</h1>
          <p className="type-body text-muted-foreground">{t("hint", { name: shown.name })}</p>
        </header>
      ) : (
        <NothingToShow
          icon={MessageSquareHeart}
          title={t("decided.title")}
          description={t("decided.description")}
        />
      )}
      {shown.places.map((place) =>
        place.proposals.length > 0 ? (
          <PlaceOpinion
            key={place.id}
            place={place}
            named={shown.places.length > 1}
            token={token}
            frame={frame}
          />
        ) : open ? (
          <section key={place.id} className="flex flex-col gap-1">
            <h2 className="type-title wrap-anywhere">{place.title}</h2>
            <p className="type-body text-muted-foreground">{t("decided.place")}</p>
          </section>
        ) : null,
      )}
    </div>
  );
}

type Values = { proposal: string; words: string };

/** One place: its proposals, the one they choose, and what they say of it, sent over the last. */
function PlaceOpinion({
  place,
  named,
  token,
  frame,
}: {
  place: ClientPlace;
  named: boolean;
  token: string;
  frame: Frame;
}) {
  const t = useTranslations("proposals.client");
  const v = useValidationMessages();
  const title = useId();
  const router = useRouter();
  const send = useSendOpinion();
  const say = useOutcome();
  const [sent, setSent] = useState(false);
  /** The version of the one chosen they looked at: the page is read again under them. */
  const [looked, setLooked] = useState(
    () => place.proposals.find(({ id }) => id === place.opinion?.proposalId)?.version,
  );
  /** Refused, the proposal having changed under them: it is shown again, to be looked at again. */
  const [changed, setChanged] = useState(false);
  const { opinion } = place;
  const form = useAppForm<Values>({
    resolver: zodResolver(
      z.object({
        proposal: z.string().min(1, v.required),
        words: z.string().max(PROPOSAL_LIMITS.opinion, v.tooLong(PROPOSAL_LIMITS.opinion)),
      }),
    ),
    defaultValues: { proposal: opinion?.proposalId ?? "", words: opinion?.words ?? "" },
  });
  const wanted = useWatch({ control: form.control, name: "proposal" });
  const one = place.proposals.find(({ id }) => id === wanted);
  const chosen = one?.id ?? "";
  const moved =
    changed || (one !== undefined && one.version !== looked) || (opinion?.stale === true && !sent);
  const said =
    !moved && (sent || (opinion !== null && !opinion.stale && opinion.proposalId === chosen));

  async function onSubmit({ proposal, words }: Values) {
    if (!one) return;
    const { version } = one;
    const done = await say(send.mutateAsync({ token, proposal, version, words: words.trim() }), {
      form,
      handled: (error) => {
        const moved = error instanceof ApiRequestError && error.code === "CONFLICT";
        if (moved) {
          setChanged(true);
          router.refresh();
        }
        return moved;
      },
    });
    if (!done) return;
    setSent(true);
    setLooked(version);
    setChanged(false);
    form.reset({ proposal, words });
    router.refresh();
  }

  return (
    <section aria-labelledby={named ? title : undefined}>
      <Form form={form} guard={false} onSubmit={onSubmit} className="flex flex-col gap-6">
        {named ? (
          <h2 id={title} className="type-title wrap-anywhere">
            {place.title}
          </h2>
        ) : null}
        <RadioGroup
          aria-label={named ? place.title : t("title")}
          className="grid-cols-1 gap-8 md:grid-cols-2"
          value={chosen || null}
          onValueChange={(id) => {
            form.setValue("proposal", id);
            setLooked(place.proposals.find((shown) => shown.id === id)?.version);
            setSent(false);
            setChanged(false);
          }}
        >
          {place.proposals.map((proposal) => (
            <Choice
              key={proposal.id}
              proposal={proposal}
              chosen={proposal.id === chosen}
              frame={frame}
            />
          ))}
        </RadioGroup>
        <div
          className={cn(
            "sticky bottom-2 z-10 -mx-2 md:mx-auto md:w-full md:max-w-xl",
            !chosen && "hidden",
          )}
        >
          {/* A panel over the pages, as those over a board. */}
          <div className="quiet-fields flex flex-col gap-3 rounded-surface board-surface p-4">
            {moved ? (
              <p role="alert" className="type-body text-warning-text">
                {t("changed")}
              </p>
            ) : null}
            <FormField control={form.control} name="words" label={t("why")}>
              {(field, props) => (
                <Textarea
                  {...field}
                  {...props}
                  rows={2}
                  maxLength={PROPOSAL_LIMITS.opinion}
                  placeholder={t("optional")}
                  onChange={(event) => {
                    field.onChange(event);
                    setSent(false);
                  }}
                />
              )}
            </FormField>
            <FormSubmit className="mb-safe-bottom w-full">
              {t(opinion ? "sendAgain" : "send")}
            </FormSubmit>
            <LiveRegion className="type-body text-muted-foreground empty:hidden">
              {said && !form.formState.isDirty ? t("sent") : null}
            </LiveRegion>
          </div>
        </div>
      </Form>
    </section>
  );
}

/** A proposal, its pages whole and large: pressed anywhere, it is the one chosen. */
function Choice({ proposal, chosen, frame }: { proposal: Shown; chosen: boolean; frame: Frame }) {
  const name = useId();
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: its radio names itself by it
    <label className="flex min-w-0 cursor-pointer flex-col gap-4 self-start">
      <span
        className={cn(
          "flex flex-col gap-3 rounded-surface choice-ring transition-colors duration-(--duration-fast)",
          chosen ? "outline-foreground" : "outline-transparent",
        )}
      >
        {proposal.pages.map((page) => (
          <Page key={page.id} page={pageOf(proposal, page)} w={page.w} h={page.h} frame={frame} />
        ))}
      </span>
      <span className="flex items-center gap-3">
        <RadioGroupItem value={proposal.id} aria-labelledby={name} className="size-6" />
        <span id={name} className="type-heading wrap-anywhere">
          {proposal.name}
        </span>
      </span>
    </label>
  );
}

const pageOf = (proposal: Shown, page: Shown["pages"][number]): Framed => ({
  // What it shows, which its address says, so a screen written again is shown again.
  id: `${proposal.id} ${page.id} ${new URL(page.url).search}`,
  title: proposal.name,
  url: page.url,
  version: 1,
  w: page.w,
});
