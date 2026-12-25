"use client";

import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { AuthCard } from "@/modules/auth/components/auth-card";
import { AuthForm } from "@/modules/auth/components/auth-form";

/** The sign-in page itself, in the window a public board opens to ask (SHR-10): its form beside its board. */
export function SignInPanel({ next, aside }: { next: string; aside: ReactNode }) {
  return (
    <div className="grid h-full lg:grid-cols-2">
      <div className="flex flex-col overflow-y-auto px-(--spacing-page) py-6 md:px-10">
        <div className="flex min-h-8 items-center">
          <Logo />
        </div>
        <div className="mx-auto my-auto flex w-full max-w-sm flex-col gap-7 py-10">
          <AuthCard>
            <AuthForm providers={[]} next={next} />
          </AuthCard>
        </div>
      </div>
      {aside}
    </div>
  );
}
