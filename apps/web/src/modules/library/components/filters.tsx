"use client";

import type { LibrarySought } from "@app/data/modules/library/keys";
import { LIBRARY_DEVICES, LIBRARY_TYPES, type LibraryType } from "@app/types/modules/library/enums";
import { Monitor, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Swatch } from "@/components/swatch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { COLOURS } from "../lib/colours";

const ICONS = { computer: Monitor, phone: Smartphone } as const;
/** The value of the choice that asks nothing. */
const ALL = "all";

/** What a reference is, the screen it is made for, and a colour of it: pressed, each asks at once. */
export function Filters({
  sought,
  held,
  onSought,
}: {
  sought: LibrarySought;
  /** The types some reference is of: no other is offered. */
  held: ReadonlySet<LibraryType>;
  onSought: (sought: LibrarySought) => void;
}) {
  const t = useTranslations("library");
  const type = useTranslations("common.references.types");
  const { type: asked, device, colour, ...rest } = sought;
  const ask = (next: Pick<LibrarySought, "type" | "device" | "colour">) =>
    onSought({
      ...rest,
      ...(next.type ? { type: next.type } : {}),
      ...(next.device ? { device: next.device } : {}),
      ...(next.colour ? { colour: next.colour } : {}),
    });
  return (
    <div className="seek-row">
      <ToggleGroup
        type="single"
        aria-label={t("types")}
        value={asked ?? ALL}
        onValueChange={(next) =>
          ask({ type: LIBRARY_TYPES.find((one) => one === next), device, colour })
        }
        className="seek-types"
      >
        <ToggleGroupItem value={ALL} className="seek-type">
          {t("all")}
        </ToggleGroupItem>
        {LIBRARY_TYPES.filter((one) => held.has(one) || one === asked).map((one) => (
          <ToggleGroupItem key={one} value={one} className="seek-type">
            {type(one)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="seek-end">
        <ToggleGroup
          type="single"
          aria-label={t("device")}
          value={device ?? ""}
          onValueChange={(next) =>
            ask({ type: asked, device: LIBRARY_DEVICES.find((one) => one === next), colour })
          }
          className="gap-0"
        >
          {LIBRARY_DEVICES.map((one) => {
            const Icon = ICONS[one];
            return (
              <Hint key={one} label={t(`devices.${one}`)}>
                <ToggleGroupItem
                  value={one}
                  aria-label={t(`devices.${one}`)}
                  className="seek-device"
                >
                  <Icon aria-hidden />
                </ToggleGroupItem>
              </Hint>
            );
          })}
        </ToggleGroup>
        <Colour colour={colour} onColour={(next) => ask({ type: asked, device, colour: next })} />
      </div>
    </div>
  );
}

function Colour({
  colour,
  onColour,
}: {
  colour: string | undefined;
  onColour: (colour: string | undefined) => void;
}) {
  const t = useTranslations("library");
  const [isOpen, setOpen] = useState(false);
  const known = COLOURS.find(({ hex }) => hex === colour);
  const name = known ? t(`colours.${known.name}`) : t("colour");
  const choose = (next: string | undefined) => {
    onColour(next);
    setOpen(false);
  };
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <Hint label={name}>
        <PopoverTrigger className="seek-colour focus-visible:focus-ring focus-visible:ring-ring">
          {colour ? (
            <Swatch round color={`#${colour}`} className="size-6" />
          ) : (
            <span aria-hidden="true" className="seek-any" />
          )}
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" sideOffset={8} aria-label={t("colour")} className="w-auto p-4">
        <ul className="grid grid-cols-6 gap-2">
          {COLOURS.map(({ name: one, hex }) => (
            <li key={one}>
              <Hint label={t(`colours.${one}`)}>
                <button
                  type="button"
                  aria-pressed={hex === colour}
                  className="seek-colour focus-visible:focus-ring focus-visible:ring-ring"
                  onClick={() => choose(hex === colour ? undefined : hex)}
                >
                  <Swatch round color={`#${hex}`} className="size-8" />
                </button>
              </Hint>
            </li>
          ))}
          <li>
            <Hint label={t("anyColour")}>
              <button
                type="button"
                aria-pressed={!colour}
                className="seek-colour focus-visible:focus-ring focus-visible:ring-ring"
                onClick={() => choose(undefined)}
              >
                <span aria-hidden="true" data-large="" className="seek-any" />
              </button>
            </Hint>
          </li>
        </ul>
      </PopoverContent>
    </Popover>
  );
}
