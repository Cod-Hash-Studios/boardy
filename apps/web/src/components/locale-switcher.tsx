"use client";

import { LOCALES, type Locale } from "@app/types";
import { ChevronDown, Languages } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { hasLocale, useTranslations } from "next-intl";
import { useId, useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { useLeaveGuard } from "@/components/unsaved-changes";
import { useAppLocale } from "@/hooks/use-app-locale";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

interface LocaleSwitcherProps {
  /**
   * Saves the choice on the account. On a refusal the page stays, so its banner is not
   * taken down by the page rerendering in the other language.
   */
  onChange?: (locale: Locale) => Promise<boolean>;
  /** Draws the current language on its trigger, named by a label elsewhere: a setting's row. */
  labelledBy?: string;
  /** Draws an entry of the menu it stands in, which opens the languages beside it. */
  submenu?: boolean;
  /** Draws both languages side by side, the current one pressed: the sign-in page's (AUTH-04). */
  segmented?: boolean;
}

/**
 * Switches the URL locale in place. With `onChange`, the preference is also
 * stored on the account so emails follow the same language.
 */
export function LocaleSwitcher({ onChange, labelledBy, submenu, segmented }: LocaleSwitcherProps) {
  const t = useTranslations("common.locale");
  const locale = useAppLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const leave = useLeaveGuard();
  const triggerId = useId();

  function select(next: Locale) {
    if (next === locale) return;
    // The page rerenders in the other language, so unsaved changes ask first.
    leave(() => switchTo(next));
  }

  function switchTo(next: Locale) {
    startTransition(async () => {
      if (onChange && !(await onChange(next))) return;
      // `usePathname` returns the template (`/invitations/[id]`), so the params must go with it.
      // The cast: the compiler cannot match a route union to a plain params record,
      // but both are the current route's, so they match at run time.
      const href = {
        pathname,
        params,
        query: Object.fromEntries(searchParams),
      } as Parameters<typeof router.replace>[0];
      router.replace(href, { locale: next });
    });
  }

  // A radio group, so the current locale is announced as checked, not unavailable.
  const choices = (
    <DropdownMenuRadioGroup
      value={locale}
      onValueChange={(next) => hasLocale(LOCALES, next) && select(next)}
    >
      {LOCALES.map((value) => (
        <DropdownMenuRadioItem key={value} value={value} disabled={pending}>
          {t(value)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );

  if (segmented)
    return (
      <fieldset className="flex items-center gap-1 rounded-full bg-background p-1">
        <legend className="sr-only">{t("label")}</legend>
        {LOCALES.map((value) => (
          <button
            key={value}
            type="button"
            lang={value}
            aria-pressed={value === locale}
            disabled={pending}
            onClick={() => select(value)}
            className={cn(
              "h-8 min-w-10 rounded-full px-3 type-caption font-semibold transition-colors focus-visible:focus-ring focus-visible:ring-ring",
              value === locale
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            {/* The visible code first, so the name a voice command says holds it (WCAG 2.5.3). */}
            {value.toUpperCase()}
            <span className="sr-only"> · {t(value)}</span>
          </button>
        ))}
      </fieldset>
    );

  if (submenu)
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Languages />
          {t("label")}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>{choices}</DropdownMenuSubContent>
      </DropdownMenuSub>
    );

  return (
    <DropdownMenu>
      {labelledBy ? (
        <DropdownMenuTrigger
          render={
            // Its row's label, then the language it shows (WCAG 2.5.3).
            <Button
              id={triggerId}
              variant="outline"
              aria-labelledby={`${labelledBy} ${triggerId}`}
              pending={pending}
            />
          }
        >
          {t(locale)}
          <ChevronDown />
        </DropdownMenuTrigger>
      ) : (
        <Hint label={t("label")}>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" pending={pending} />}>
            <Languages />
          </DropdownMenuTrigger>
        </Hint>
      )}
      <DropdownMenuContent align="end">{choices}</DropdownMenuContent>
    </DropdownMenu>
  );
}
