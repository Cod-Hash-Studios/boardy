import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Link } from "@/i18n/navigation";
import { AuthBoard } from "./auth-board";

/**
 * The signed-out and first-run pages (`AUTH · Sign in`, `ONB · Onboarding`), in two columns from a
 * computer's width: the mark, a corner for the language and the form on the page's ground, on the
 * left; a board with real screens on it, what the person is about to enter, on the right. Below
 * that width the form stands alone.
 */
export function AuthShell({ corner, children }: { corner?: ReactNode; children: ReactNode }) {
  return (
    <main className="grid flex-1 lg:grid-cols-2">
      <div className="flex flex-col px-(--spacing-page) py-6 md:px-10">
        <div className="flex min-h-8 items-center justify-between gap-4">
          <Link
            href="/"
            className="rounded-control focus-visible:focus-ring focus-visible:ring-ring"
          >
            <Logo />
          </Link>
          {corner}
        </div>
        <div className="mx-auto my-auto flex w-full max-w-sm flex-col gap-7 py-10">{children}</div>
      </div>
      <AuthBoard />
    </main>
  );
}
