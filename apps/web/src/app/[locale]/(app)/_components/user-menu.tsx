"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { isPlatformAdmin } from "@app/utils/roles";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  SunMoon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import { useTransition } from "react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useLeaveGuard } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { Link, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";
import { getInitials, hashColor } from "@/lib/format";
import { useUpdateLocale } from "@/modules/account/hooks";

const THEMES = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
] as const;

/**
 * The person at the sidebar's foot, modelled on shadcn's `NavUser`: their
 * avatar, name and email, opening on their settings, the operator area for
 * a platform admin alone (its pages keep their own check), the scheme and
 * the language, each a submenu, and the sign-out. Folded to the rail, the avatar
 * alone; on a phone, the sheet's foot.
 */
export function UserMenu() {
  const t = useTranslations("common");
  const { theme, setTheme } = useTheme();
  const say = useOutcome();
  const router = useRouter();
  const { data: user } = useMe();
  const queryClient = useQueryClient();
  const [pending, startTransition] = useTransition();
  const leave = useLeaveGuard();
  const updateLocale = useUpdateLocale();

  if (!user) return null;

  function handleSignOut() {
    startTransition(async () => {
      // A failed sign-out leaves the session valid, so the page stays.
      if (!(await say(signOut(queryClient).then(unwrap)))) return;
      router.push("/");
      router.refresh();
    });
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          {/* Named by what it shows (WCAG 2.5.3): the person's name and
              email, then what the menu is. The avatar beside them adds
              nothing a screen reader needs. */}
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!"
              />
            }
          >
            <Avatar className="size-9" aria-hidden>
              {user.image && <AvatarImage src={user.image} alt="" />}
              <AvatarFallback
                className="type-caption font-semibold"
                style={{
                  backgroundColor: hashColor(user.id),
                  color: "var(--color-avatar-foreground)",
                }}
              >
                {getInitials(user.name)}
              </AvatarFallback>
            </Avatar>
            <span className="grid min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
              <span className="truncate type-body-strong">{user.name}</span>
              <span className="truncate type-caption">{user.email}</span>
            </span>
            <span className="sr-only">, {t("nav.account")}</span>
            <ChevronsUpDown className="me-2 size-4 group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="end" className="w-72">
            <div className="flex items-center gap-3 p-2">
              <Avatar className="size-9" aria-hidden>
                {user.image && <AvatarImage src={user.image} alt="" />}
                <AvatarFallback
                  className="type-body-strong"
                  style={{
                    backgroundColor: hashColor(user.id),
                    color: "var(--color-avatar-foreground)",
                  }}
                >
                  {getInitials(user.name)}
                </AvatarFallback>
              </Avatar>
              <span className="grid min-w-0 flex-1">
                <span className="truncate type-body-strong">{user.name}</span>
                <span className="truncate type-body text-muted-foreground">{user.email}</span>
              </span>
            </div>
            {/* A link, which a form's unsaved changes ask about as any link. */}
            <DropdownMenuItem render={<Link href="/settings/profile" />}>
              <Settings />
              {t("nav.settings")}
            </DropdownMenuItem>
            {isPlatformAdmin(user.role) ? (
              <DropdownMenuItem render={<Link href="/admin" />}>
                <ShieldCheck />
                {t("nav.admin")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <SunMoon />
                {t("theme.label")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                  {THEMES.map(({ value, icon: Icon }) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      <Icon />
                      {t(`theme.${value}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <LocaleSwitcher
              submenu
              // Saves the account's language for its emails. On a refusal the page keeps its language.
              onChange={async (locale) => (await say(updateLocale.mutateAsync(locale))) !== null}
            />
            <DropdownMenuItem
              className="mt-2"
              onSelect={() => leave(handleSignOut)}
              disabled={pending}
            >
              <LogOut />
              {t("signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
