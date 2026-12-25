import { ApiRequestError } from "@app/data/api-client";
import { useCreateProposalLink } from "@app/data/modules/proposals/hooks";
import { LINK_DAYS, PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { MessageSquareHeart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { z } from "zod";
import { CopyLink } from "@/components/copy-link";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";
import { useValidationMessages } from "@/lib/validation";
import { OpenLinks } from "./open-links";
import type { Place } from "./places";

/** PRP-19: the links by which clients say which proposal they prefer: made, and taken back. */
export function ClientLinks({ boardId, places }: { boardId: string; places: readonly Place[] }) {
  const t = useTranslations("proposals.links");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <MessageSquareHeart aria-hidden />
        {t("ask")}
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t("title")}
        description={t("description")}
      >
        <Links boardId={boardId} places={places} />
      </ResponsiveDialog>
    </>
  );
}

/** What the dialog holds, and forgets as it closes: an address is told this once. */
function Links({ boardId, places }: { boardId: string; places: readonly Place[] }) {
  const [made, setMade] = useState<Made | null>(null);
  return (
    // With no link open, their list takes no room under the form.
    <div className="flex flex-col gap-8 has-[section:empty]:gap-0">
      <NewLink boardId={boardId} places={places} made={made} onMade={setMade} />
      <OpenLinks
        boardId={boardId}
        onRevoked={(id) => setMade((told) => (told?.id === id ? null : told))}
      />
    </div>
  );
}

const nameOf = (place: Place) => place.screens[0]?.name ?? "";

type Values = { name: string; places: string[]; days: string };
/** The link just made: its address is told until another is asked for, or it is taken back. */
type Made = { id: string; name: string; token: string };

/** The link's form, then its address, which is told this once. */
function NewLink({
  boardId,
  places,
  made,
  onMade,
}: {
  boardId: string;
  places: readonly Place[];
  made: Made | null;
  onMade: (made: Made | null) => void;
}) {
  const t = useTranslations("proposals.links");
  const v = useValidationMessages();
  const locale = useLocale();
  const create = useCreateProposalLink();
  const say = useOutcome();
  // Back from an address, the form takes the focus of the button that left with it.
  const [again, setAgain] = useState(false);
  const once = useId();
  const form = useAppForm<Values>({
    resolver: zodResolver(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, v.required)
          .max(PROPOSAL_LIMITS.linkName, v.tooLong(PROPOSAL_LIMITS.linkName)),
        places: z.string().array().min(1, v.required).max(PROPOSAL_LIMITS.linkPlaces),
        days: z.string(),
      }),
    ),
    defaultValues: {
      name: "",
      places: places.slice(0, PROPOSAL_LIMITS.linkPlaces).map((place) => place.key),
      days: String(LINK_DAYS[1]),
    },
  });

  async function onSubmit({ name, places: chosen, days }: Values) {
    const lasts = LINK_DAYS.find((one) => String(one) === days) ?? LINK_DAYS[1];
    const done = await say(
      create.mutateAsync({ boardId, input: { name, places: chosen, days: lasts } }),
      {
        form,
        handled: (error) => {
          const full = error instanceof ApiRequestError && error.code === "CONFLICT";
          if (full) form.setError("root", { message: t("full", { max: PROPOSAL_LIMITS.links }) });
          return full;
        },
      },
    );
    if (!done?.value.token) return;
    form.reset();
    const { id, token } = done.value;
    onMade({ id, name: name.trim(), token });
  }

  if (made) {
    const address = `${window.location.origin}${getPathname({
      href: { pathname: "/opinion/[token]", params: { token: made.token } },
      locale,
    })}`;
    return (
      <section aria-label={t("made", { name: made.name })} className="flex flex-col gap-3">
        <h3 className="type-body-strong wrap-anywhere">{t("made", { name: made.name })}</h3>
        <p id={once} className="type-body text-muted-foreground">
          {t("once")}
        </p>
        {/* It takes the place of the button pressed, and is told this once. */}
        <Input
          readOnly
          autoFocus
          aria-label={t("address")}
          aria-describedby={once}
          value={address}
        />
        <div className="flex flex-wrap gap-2">
          <CopyLink
            value={address}
            labels={{
              copy: t("copy"),
              copied: t("copied"),
              announced: t("announced"),
              refused: t("refused"),
            }}
          />
          <Button
            variant="ghost"
            onClick={() => {
              setAgain(true);
              onMade(null);
            }}
          >
            {t("another")}
          </Button>
        </div>
      </section>
    );
  }
  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField
        control={form.control}
        name="name"
        label={t("client")}
        description={t("clientHint")}
      >
        {(field, props) => <Input {...field} {...props} autoFocus={again} autoComplete="off" />}
      </FormField>
      {places.length > 1 ? (
        <FormField control={form.control} name="places" label={t("places")}>
          {(field, props) => (
            <fieldset {...props} aria-label={t("places")} className="flex flex-col gap-2">
              {places.map((place) => (
                <Label key={place.key} className="type-body wrap-anywhere">
                  <Checkbox
                    checked={field.value.includes(place.key)}
                    onCheckedChange={(on) =>
                      field.onChange(
                        on === true
                          ? [...field.value, place.key]
                          : field.value.filter((key) => key !== place.key),
                      )
                    }
                  />
                  {nameOf(place)}
                </Label>
              ))}
            </fieldset>
          )}
        </FormField>
      ) : null}
      <FormField control={form.control} name="days" label={t("lasts")}>
        {(field, props) => (
          <ToggleGroup
            id={props.id}
            type="single"
            variant="segment"
            aria-label={t("lasts")}
            value={field.value}
            onValueChange={(days) => days && field.onChange(days)}
          >
            {LINK_DAYS.map((days) => (
              <ToggleGroupItem key={days} value={String(days)}>
                {t("days", { days })}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </FormField>
      <FormSubmit className="self-end">{t("create")}</FormSubmit>
    </Form>
  );
}
