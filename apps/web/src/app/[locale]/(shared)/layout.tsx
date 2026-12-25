import type { Metadata } from "next";
import { PageZoomGuard } from "@/modules/boards/components/page-zoom-guard";
import { FullMessages } from "@/providers/full-messages";

// A link's address is a secret of who holds it: never indexed, never followed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * What a link opens for anyone, signed out (BRD-41: a board by its public link): the whole window,
 * no guard and no shell, and every message domain, since it shows a module's own screens.
 */
export default function SharedLayout({ children }: { children: React.ReactNode }) {
  return (
    <FullMessages>
      <PageZoomGuard />
      <main id="main">{children}</main>
    </FullMessages>
  );
}
