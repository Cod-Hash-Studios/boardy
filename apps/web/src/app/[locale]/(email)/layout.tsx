import type { Metadata } from "next";
import { PageBanner } from "@/components/page-banner";
import { FullMessages } from "@/providers/full-messages";

// Pages an email's link opens, with no guard: the person may be signed out.

/** The address holds the email's token, so no linked page may see it. */
export const metadata: Metadata = { referrer: "no-referrer" };

export default function EmailLayout({ children }: { children: React.ReactNode }) {
  return (
    <FullMessages>
      <div className="flex min-h-screen flex-col">
        <PageBanner />
        {children}
      </div>
    </FullMessages>
  );
}
