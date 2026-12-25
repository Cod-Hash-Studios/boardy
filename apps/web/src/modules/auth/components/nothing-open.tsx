"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/auth/client";
import { AuthCard } from "./auth-card";

/** Nothing is open to the person any more (AUTH-14): their own organization, `create`, or signing out. */
export function NothingOpen({ create }: { create: ReactNode }) {
  const t = useTranslations("auth.nothingOpen");
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <AuthCard>
      <header className="flex flex-col gap-2">
        <h1 className="type-display">{t("title")}</h1>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </header>
      {create}
      <Button
        variant="ghost"
        onClick={async () => {
          await signOut(queryClient);
          router.push("/login");
        }}
      >
        {t("signOut")}
      </Button>
    </AuthCard>
  );
}
