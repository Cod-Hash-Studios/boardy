import type { Metadata } from "next";

/** An address given by an agent: never indexed, and what it opens is asked again by its own page. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function OpenLayout({ children }: { children: React.ReactNode }) {
  return children;
}
