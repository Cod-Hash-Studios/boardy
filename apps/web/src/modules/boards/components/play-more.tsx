import { Copy, Ellipsis, MessageSquare, Waypoints } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { type CopyLinkLabels, copyAddress } from "@/components/copy-link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { Hint } from "@/components/ui/tooltip";
import { Link } from "@/i18n/navigation";

/** What a phone's bar has no room for: the map, the link, the comments. */
export function PlayMore({
  address,
  labels,
  comment,
  onMap,
}: {
  /** The player's address there, a path of the app's. */
  address: string;
  labels: CopyLinkLabels;
  comment: ComponentProps<typeof Link>["href"] | undefined;
  /** Opens the map, none where it is not to be seen. */
  onMap: (() => void) | undefined;
}) {
  const t = useTranslations("boards.play");
  return (
    <DropdownMenu>
      <Hint label={t("more")}>
        <DropdownMenuTrigger
          aria-label={t("more")}
          className="grid size-11 shrink-0 place-items-center rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring"
        >
          <Ellipsis aria-hidden className="size-5" />
        </DropdownMenuTrigger>
      </Hint>
      {/* The menu is drawn at the document's root, out of the player's dark ground. */}
      <DropdownMenuContent align="end" className="dark text-foreground">
        {onMap ? (
          <DropdownMenuItem onSelect={onMap}>
            <Waypoints aria-hidden />
            {t("map.title")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onSelect={async () => {
            if (await copyAddress(address)) toast.success(labels.announced);
            else toast.warning(labels.refused);
          }}
        >
          <Copy aria-hidden />
          {labels.copy}
        </DropdownMenuItem>
        {comment ? (
          <DropdownMenuItem render={<Link href={comment} />}>
            <MessageSquare aria-hidden />
            {t("comment")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
