import { cn } from "@/lib/utils";

/** A colour as it is, its edge drawn: one as pale, or as dark, as what it lies on is still seen. */
export function Swatch({
  color,
  round = false,
  className,
}: {
  color: string | undefined;
  round?: boolean;
  className: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "block shrink-0 swatch-edge",
        round ? "rounded-full" : "rounded-item",
        className,
      )}
      style={{ backgroundColor: color }}
    />
  );
}
