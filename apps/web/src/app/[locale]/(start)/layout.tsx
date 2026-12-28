import type { Metadata } from "next";
import { PageBanner } from "@/components/page-banner";
import { SignedIn } from "../(app)/_components/signed-in";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The start, over the whole window: the signed-in area's guard and providers, without its shell. */
export default function StartLayout({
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
        <main id="main" className="flex flex-1 flex-col">
          <PageBanner className="fixed inset-x-0 top-0 z-50" />
          {page}
        </main>
      )}
    >
      {children}
    </SignedIn>
  );
}
