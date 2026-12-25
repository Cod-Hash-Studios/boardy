import { LoadingTrack } from "@/components/loading-track";
import { Logo } from "@/components/logo";

/**
 * A board's wait, the one place the product's mark stands over its track: in the window's very
 * middle from the first instant, where the canvas then shows the same mark as its pictures load
 * (`canvas/editing-canvas.tsx`), so nothing moves between the two.
 */
export function BoardLoading({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="fixed inset-0 flex flex-col items-center justify-center gap-(--spacing-card) bg-backdrop"
    >
      <Logo name={false} markClassName="size-10" />
      <LoadingTrack />
      <span className="sr-only">{label}</span>
    </div>
  );
}
