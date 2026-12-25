import type { Metadata } from "next";
import { PageBanner } from "@/components/page-banner";
import { SignedIn } from "../(app)/_components/signed-in";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The page a connector's client sends its person to (AGT-03): the signed-in area's guard and
 * providers, without the app's shell, since the person came from their agent and goes back to it.
 */
export default function ConnectLayout({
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
        <div className="flex min-h-dvh flex-col bg-backdrop">
          <PageBanner />
          {page}
        </div>
      )}
    >
      {children}
    </SignedIn>
  );
}
