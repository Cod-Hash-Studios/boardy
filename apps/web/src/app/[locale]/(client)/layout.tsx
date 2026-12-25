import type { Metadata } from "next";
import { FullMessages } from "@/providers/full-messages";

// A link's address is a secret of who holds it: never indexed, never followed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * What a client opens by their link, signed out (PRP-19): a page that scrolls and zooms as any does,
 * with no guard and no shell.
 */
export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return (
    <FullMessages>
      {/* The board's tint: a white page of theirs shows where it ends. */}
      <div className="min-h-dvh bg-muted dark:bg-background">
        <main id="main" className="mx-auto w-full max-w-5xl px-(--spacing-page)">
          {children}
        </main>
      </div>
    </FullMessages>
  );
}
