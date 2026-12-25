import type { ReactNode } from "react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Link } from "@/i18n/navigation";
import { Logo } from "./logo";

/** The header of signed-out pages. The product's mark tells a visitor arriving from a link whose sign-in it is. */
export function PublicHeader({ actions }: { actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-(--spacing-stack)">
      <Link
        href="/"
        className="me-auto rounded-control focus-visible:focus-ring focus-visible:ring-ring"
      >
        <Logo />
      </Link>
      <LocaleSwitcher />
      <ThemeToggle />
      {actions}
    </header>
  );
}
