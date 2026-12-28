"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useBeginStart } from "@app/data/modules/start/hooks";
import { beginStartSchema, startWordsSchema } from "@app/types/modules/start/inputs";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Controller } from "react-hook-form";
import { z } from "zod";
import { Form, useAppForm } from "@/components/form";
import { Orbit } from "@/components/references/orbit";
import type { LibraryPicture } from "@/components/references/picture";
import { ReferenceField } from "@/components/references/reference-field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/auth/client";
import { dropWish, readWish } from "../lib/wish";
import { nameFromEmail } from "../lib/words";
import { AddressForm } from "./address-form";
import { Scene } from "./scene";

const personNameSchema = beginStartSchema.shape.name;

export interface Starter {
  kind: "site" | "app" | "brand" | "visual";
  picture: LibraryPicture;
}

/** What is waiting for the person was found since the page was drawn: it says which form it is. */
const drawnBefore = (error: unknown) =>
  error instanceof ApiRequestError &&
  (error.code === "START_INVITED" || error.code === "ONBOARDING_DONE");

/**
 * The first page of who was invited nowhere (STA-01 to STA-04): what they want to make, in one
 * field. Sent, it ends the onboarding: the organization, the project and the board are made of it.
 * Said on the landing already, it is not asked again (STA-24).
 */
export function Arrival({
  name,
  email,
  starters,
  around,
  marks,
  load = (path) => window.location.assign(path),
}: {
  /** As the provider gave it, or nothing. */
  name: string;
  email: string;
  starters: readonly Starter[];
  /** What stands around the question. */
  around: readonly LibraryPicture[];
  marks: ReactNode;
  /** Loads the next page as a whole document: a test records it instead. */
  load?: (path: string) => void;
}) {
  const t = useTranslations("start.arrival");
  const locale = useAppLocale();
  const say = useOutcome("start.errors");
  const begin = useBeginStart();
  const form = useAppForm<{ words: string }>({
    resolver: zodResolver(z.object({ words: startWordsSchema })),
    defaultValues: { words: "" },
  });
  const words = form.watch("words");

  const write = (next: string) =>
    form.setValue("words", next.slice(0, START_LIMITS.words), { shouldDirty: true });

  async function onSubmit({ words: said }: { words: string }) {
    const known = personNameSchema.safeParse(name);
    const input = { words: said, name: known.success ? known.data : nameFromEmail(email) };
    const begun = await say(begin.mutateAsync(input), {
      form,
      handled: (error) => {
        if (!drawnBefore(error)) return false;
        load(getPathname({ href: "/onboarding", locale }));
        return true;
      },
    });
    // A whole document, as the onboarding's end always was: a page kept by the client's cache from
    // before it would send back here.
    if (!begun) return;
    dropWish();
    load(getPathname({ href: "/start", locale }));
  }

  const submit = form.handleSubmit(onSubmit);
  const taken = useRef(false);
  useEffect(() => {
    if (taken.current) return;
    taken.current = true;
    const wish = readWish();
    if (!wish) return;
    write(wish.words);
    if (wish.sent) void submit();
  });

  return (
    <Scene aside={<Invited email={email} load={load} />} behind={<Orbit pictures={around} />}>
      <Form form={form} guard={false} onSubmit={onSubmit} className="ask">
        <h1 className="scene-title">{t("title")}</h1>
        <Controller
          control={form.control}
          name="words"
          render={({ field: { ref, name: field, onBlur } }) => (
            <ReferenceField
              field={{ ref, name: field, onBlur }}
              words={words}
              onWords={write}
              label={t("title")}
              placeholder={t("placeholder")}
              marks={marks}
              send={t("send")}
              ready={words.trim().length >= START_LIMITS.wordsMin}
              pending={form.formState.isSubmitting}
            />
          )}
        />
        {starters.length > 0 && (
          <div className="ask-kinds">
            {starters.map(({ kind, picture }) => (
              <button
                key={kind}
                type="button"
                className="ask-kind panel-surface focus-visible:focus-ring focus-visible:ring-ring"
                onClick={() => {
                  write(t(`examples.${kind}`));
                  form.setFocus("words");
                }}
              >
                {/* biome-ignore lint/performance/noImgElement: drawn at its two sizes already, which the optimiser would only store again. */}
                <img src={picture.small} alt="" width={picture.width} height={picture.height} />
                {t(`kinds.${kind}`)}
              </button>
            ))}
          </div>
        )}
      </Form>
    </Scene>
  );
}

/**
 * An invitation is sent to an address: one signed in with another finds nothing waiting. Its link
 * pasted opens it, and signing out is how the other account is taken (ONB-07).
 */
function Invited({ email, load }: { email: string; load: (path: string) => void }) {
  const t = useTranslations("start.arrival");
  const router = useRouter();
  const queryClient = useQueryClient();
  const ours = (address: string) => URL.parse(address)?.origin === window.location.origin;
  return (
    <Popover>
      <PopoverTrigger className="scene-quiet rounded-control focus-visible:focus-ring focus-visible:ring-ring">
        {t("invited")}
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} className="scene w-80 p-4">
        <AddressForm
          label={t("inviteLink")}
          placeholder={t("inviteLinkPlaceholder")}
          refused={t("inviteLinkRefused")}
          accepts={ours}
          submit={t("inviteOpen")}
          onAddress={(address) => {
            const { pathname, search } = new URL(address);
            load(pathname + search);
          }}
        />
        <div className="flex flex-col items-start gap-1 text-muted-foreground">
          <p className="w-full truncate">{t("signedInAs", { email })}</p>
          <button
            type="button"
            className="rounded-control type-body-strong text-foreground underline-offset-4 hover:underline focus-visible:focus-ring focus-visible:ring-ring"
            onClick={async () => {
              await signOut(queryClient);
              router.push("/login");
            }}
          >
            {t("notYou")}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
