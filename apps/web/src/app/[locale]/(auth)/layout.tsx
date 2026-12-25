import type { Metadata } from "next";
import { PageBanner } from "@/components/page-banner";
import { FullMessages } from "@/providers/full-messages";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <FullMessages>
      <PageBanner />
      {children}
    </FullMessages>
  );
}
