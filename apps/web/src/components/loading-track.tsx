import { cn } from "@/lib/utils";

/**
 * A wait with no measure: a short track whose segment crosses it on a loop,
 * from out of its start to out of its end, on the kit's entrance animation
 * (`tw-animate-css`); reduced motion holds it still in the middle.
 */
export function LoadingTrack({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="loading-track"
      className={cn("relative block h-1 w-24 overflow-hidden rounded-full bg-muted", className)}
    >
      <span className="absolute inset-y-0 start-full w-8 animate-in rounded-full bg-primary duration-(--duration-loop) ease-in-out repeat-infinite slide-in-from-start-32 motion-reduce:start-8 motion-reduce:animate-none" />
    </span>
  );
}
