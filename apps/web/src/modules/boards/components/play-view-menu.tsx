import { ChevronDown, Columns3, Frame, Monitor, Smartphone, Tablet } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { canTurn, DEVICE_IDS, DEVICES, displayOf, isDevice, type PlayView } from "./play-view";

const ICONS = { phone: Smartphone, tablet: Tablet, computer: Monitor };
const iconOf = (as: PlayView) =>
  isDevice(as) ? ICONS[DEVICES[as].kind] : as === "compare" ? Columns3 : Frame;
/** The run over the whole window has its own button. */
const LISTED = ["screen", ...DEVICE_IDS, "compare"] as const satisfies readonly PlayView[];

/** On a phone, none of a phone: the whole window is one. */
const IN_HAND = LISTED.filter((as) => !isDevice(as) || DEVICES[as].kind !== "phone");

/** What the screen is shown in: its own size, a device, upright or on its side (PRO-08), or three (PRO-10). */
export function PlayViewMenu({
  as: shownAs,
  turned,
  onShow,
  onTurn,
  compact = false,
}: {
  as: PlayView;
  turned: boolean;
  onShow: (as: PlayView) => void;
  onTurn: (turned: boolean) => void;
  /** Its icon alone, among a phone's controls. */
  compact?: boolean;
}) {
  const t = useTranslations("boards.play");
  const nameOf = (as: PlayView) =>
    isDevice(as) ? t(`devices.${as}`) : t(as === "compare" ? "compare" : "asDrawn");
  const Icon = iconOf(shownAs);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("shownIn", { device: nameOf(shownAs) })}
        className={
          compact
            ? "grid size-11 shrink-0 place-items-center rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring"
            : buttonVariants({ variant: "secondary" })
        }
      >
        <Icon aria-hidden className={compact ? "size-5" : undefined} />
        {compact ? null : (
          <>
            {nameOf(shownAs)}
            <ChevronDown aria-hidden />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={shownAs}
          onValueChange={(value) => {
            const as = LISTED.find((view) => view === value);
            if (as) onShow(as);
          }}
        >
          {(compact ? IN_HAND : LISTED).map((as) => {
            const Kind = iconOf(as);
            const display = isDevice(as) ? displayOf(as, turned) : null;
            return (
              <DropdownMenuRadioItem key={as} value={as}>
                <Kind aria-hidden />
                {nameOf(as)}
                {display ? (
                  <DropdownMenuShortcut className="tracking-normal tabular-nums">
                    {display.w} × {display.h}
                  </DropdownMenuShortcut>
                ) : null}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        {canTurn(shownAs) ? (
          <DropdownMenuGroup>
            <DropdownMenuCheckboxItem checked={turned} onCheckedChange={onTurn}>
              {t("turned")}
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
