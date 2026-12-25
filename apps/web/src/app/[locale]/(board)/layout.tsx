import type { Metadata } from "next";
import { PageBanner } from "@/components/page-banner";
import { PageZoomGuard } from "@/modules/boards/components/page-zoom-guard";
import { SignedIn } from "../(app)/_components/signed-in";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * A board over the whole window (`BOARD · Editor · Main`): the signed-in area's guard and
 * providers, without the app's sidebar and header, so the keyboard never walks through a shell
 * hidden behind the canvas.
 */
export default function BoardLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  return (
    <SignedIn
      params={params}
      frame={(page) => (
        <main id="main" data-board="">
          <PageZoomGuard />
          {/* Over the board, not above it: the canvas keeps the whole window. */}
          <PageBanner className="fixed inset-x-0 top-0 z-50" />
          {page}
        </main>
      )}
    >
      {children}
    </SignedIn>
  );
}
