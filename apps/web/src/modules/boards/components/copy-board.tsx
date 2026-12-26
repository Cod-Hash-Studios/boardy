"use client";

import { useCopyBoard, useCopyDestinations } from "@app/data/modules/screens/hooks";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { CopyDestinationDTO } from "@app/types/modules/screens/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { QueryState } from "@/components/query-state";
import { RowsSkeleton } from "@/components/skeletons";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { errorKeyOf } from "@/lib/error-key";
import { useValidationMessages } from "@/lib/validation";

type Values = { name: string; destination: string };

/** A destination's value in the select: its organization and its project, told apart again as it is sent. */
const placeOf = (organizationId: string, projectId: string) => `${organizationId}:${projectId}`;

/**
 * The copy's form (BRD-47): the name it takes, and where it goes, the projects the person may
 * create a board in, under the organization each is of. The board's own project comes chosen, when
 * the person may create in it. Once made, « Ouvrir » leads to it, in whichever organization it is.
 */
export function CopyBoard({
  board,
  projectId,
  open,
  onDone,
}: {
  board: BoardCardDTO;
  projectId: string | null;
  open: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("boards.grid.copy");
  const destinations = useCopyDestinations(board.id, open);
  return (
    <QueryState query={destinations} skeleton={<RowsSkeleton rows={4} />} error={t("loadError")}>
      {(places) => (
        <CopyBoardForm board={board} projectId={projectId} places={places} onDone={onDone} />
      )}
    </QueryState>
  );
}

function CopyBoardForm({
  board,
  projectId,
  places,
  onDone,
}: {
  board: BoardCardDTO;
  projectId: string | null;
  places: readonly CopyDestinationDTO[];
  onDone: () => void;
}) {
  const t = useTranslations("boards.grid.copy");
  const v = useValidationMessages();
  const router = useRouter();
  const copy = useCopyBoard();
  const say = useOutcome("screens.errors");
  const all = places.flatMap((place) =>
    place.projects.map((project) => ({
      value: placeOf(place.organization.id, project.id),
      organizationId: place.organization.id,
      project,
    })),
  );
  const own = all.find((one) => one.project.id === projectId) ?? all[0];
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(BOARD_LIMITS.nameMin, v.tooShort(BOARD_LIMITS.nameMin))
      .max(BOARD_LIMITS.name, v.tooLong(BOARD_LIMITS.name)),
    destination: z.string().min(1, v.required),
  });
  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: t("defaultName", { name: board.name }).slice(0, BOARD_LIMITS.name),
      destination: own?.value ?? "",
    },
  });
  if (all.length === 0) return <p className="type-body text-muted-foreground">{t("nowhere")}</p>;
  async function onSubmit({ name, destination }: Values) {
    const chosen = all.find((one) => one.value === destination);
    if (!chosen) return;
    const made = await say(
      copy.mutateAsync({
        boardId: board.id,
        input: { name, projectId: chosen.project.id, organizationId: chosen.organizationId },
      }),
      {
        done: t("done", { name: name.trim(), project: chosen.project.name }),
        offer: ({ id }) => ({
          label: t("open"),
          onClick: () => router.push({ pathname: "/boards/[boardId]", params: { boardId: id } }),
        }),
        form,
        into: chosen.organizationId,
        // The full organization's window takes this one's place, and never stands over it.
        handled: (error) => {
          const full = errorKeyOf(error) === "ORGANIZATION_BOUNDS_REACHED";
          if (full) onDone();
          return full;
        },
      },
    );
    if (made) onDone();
  }
  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField control={form.control} name="name" label={t("name")}>
        {(field, props) => <Input {...field} {...props} autoComplete="off" />}
      </FormField>
      <FormField control={form.control} name="destination" label={t("destination")}>
        {(field, props) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger {...props} className="w-full">
              <SelectValue>
                {all.find((one) => one.value === field.value)?.project.name ?? ""}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {places.map((place) => (
                <SelectGroup key={place.organization.id}>
                  <SelectLabel>{place.organization.name}</SelectLabel>
                  {place.projects.map((project) => (
                    <SelectItem key={project.id} value={placeOf(place.organization.id, project.id)}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormSubmit className="self-end">{t("submit")}</FormSubmit>
    </Form>
  );
}
