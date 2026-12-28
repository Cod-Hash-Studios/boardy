import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { LIBRARY } from "@/components/references/library";
import { Orbit } from "@/components/references/orbit";
import { Link } from "@/i18n/navigation";

/**
 * The signed-out and first-run pages (`AUTH · Sign in`, `ONB · Onboarding`): the mark, one question
 * in the middle, and pictures of what is made here around it.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex flex-1 flex-col items-center justify-center px-(--spacing-page) py-10">
      <Orbit pictures={LIBRARY} />
      <div className="orbit-middle flex w-full max-w-md flex-col items-center gap-7">
        <Link href="/" className="rounded-control focus-visible:focus-ring focus-visible:ring-ring">
          <Logo />
        </Link>
        <div className="flex w-full flex-col gap-7">{children}</div>
      </div>
    </main>
  );
}
