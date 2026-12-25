import { LoadingTrack } from "./loading-track";
import { Logo } from "./logo";

/**
 * What covers the screen while the app shell loads after a sign-in: the
 * product's mark in the middle, the loading track under it, and a polite
 * status saying the app is starting.
 */
export function StartupScreen({ label }: { label: string }) {
  return (
    <div
      role="status"
      data-slot="startup-screen"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-(--spacing-card) bg-background"
    >
      <Logo />
      <LoadingTrack />
      <span className="sr-only">{label}</span>
    </div>
  );
}
