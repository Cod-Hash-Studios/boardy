import { cn } from "@/lib/utils";

/**
 * A loading placeholder a screen reader hears: `role="status"`, a polite live
 * region, around its `label` in visually hidden text. The text is what is read;
 * an `aria-label` on an empty region names it without giving it anything to
 * announce. Where several stand for one wait, one is labelled and the others
 * are `decorative`, hidden from assistive technology. The pulse stops under
 * `prefers-reduced-motion`. Its fill is two steps off a card (gray 4 on gray
 * 2): one step, `--muted`, all but vanished on a card in the soft preset.
 */
type SkeletonProps = React.ComponentProps<"div"> &
  ({ label: string; decorative?: false } | { decorative: true; label?: never });

function Skeleton({ className, label, decorative, ...props }: SkeletonProps) {
  const shape = cn(
    "animate-pulse rounded-control bg-secondary-hover motion-reduce:animate-none",
    className,
  );
  if (decorative) {
    return <div data-slot="skeleton" aria-hidden="true" className={shape} {...props} />;
  }
  return (
    <div data-slot="skeleton" role="status" className={shape} {...props}>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export { Skeleton };
