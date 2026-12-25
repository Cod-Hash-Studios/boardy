import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/** Shown when the dev sign-in would answer: the API publishes its test code, a local stack's alone. */
export function DevLoginLink({ config }: { config: PublicConfigDTO | null }) {
  const t = useTranslations("auth.devLogin");
  if (!config?.auth.testCode) return null;
  return (
    <Link
      href="/dev-login"
      className={buttonVariants({ variant: "link", size: "sm", className: "self-center" })}
    >
      {t("link")}
    </Link>
  );
}
