import { getInitials } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * An organization's mark: its logo, or its initials on a tile, the active one's in the sidebar's
 * ink. Beside its name wherever it shows, so it says nothing a reader needs read.
 */
export function OrganizationMark({
  name,
  logo,
  active = false,
  className,
}: {
  name: string;
  logo?: string | null;
  active?: boolean;
  className?: string;
}) {
  // The API alone writes a logo, as a `data:` picture: anything else is not drawn.
  if (logo?.startsWith("data:image/"))
    return (
      // biome-ignore lint/performance/noImgElement: a `data:` address the row holds, with nothing for an optimiser to fetch.
      <img
        src={logo}
        alt=""
        aria-hidden="true"
        className={cn("size-7 shrink-0 rounded-item object-cover", className)}
      />
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-item type-caption",
        active
          ? "bg-sidebar-primary text-sidebar-primary-foreground"
          : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}
