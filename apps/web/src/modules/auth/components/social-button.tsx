"use client";

import { type ReactNode, useEffect, useState } from "react";
import { useFailure } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { useAppLocale } from "@/hooks/use-app-locale";
import { getPathname } from "@/i18n/navigation";
import type { AppPathname } from "@/i18n/routing";
import { countEvent } from "@/lib/analytics/door";
import { signIn } from "@/lib/auth/client";
import type { SocialProvider } from "../social-providers";

/** The sign-in page's pattern, which names its funnel events. */
export const SIGN_IN_PATTERN = "/login" satisfies AppPathname;

interface SocialButtonProps {
  provider: SocialProvider;
  label: string;
  errorLabel: string;
  /** A same-origin path, already validated. */
  next: string | null;
}

/**
 * Callback URLs are absolute and localized. Better Auth redirects to them from the auth origin,
 * so a relative path would land on the API server.
 */
export function SocialButton({ provider, label, errorLabel, next }: SocialButtonProps) {
  const locale = useAppLocale();
  const fail = useFailure();
  const [pending, setPending] = useState(false);

  // A page restored from the back-forward cache keeps its state, so release the button on return.
  useEffect(() => {
    const release = () => setPending(false);
    window.addEventListener("pageshow", release);
    return () => window.removeEventListener("pageshow", release);
  }, []);

  async function handleClick() {
    setPending(true);
    countEvent("sign_up_started", SIGN_IN_PATTERN);
    const origin = window.location.origin;
    const target = next ?? getPathname({ href: "/dashboard", locale });
    const { error } = await signIn.social({
      provider,
      callbackURL: `${origin}${target}`,
      errorCallbackURL: `${origin}${getPathname({ href: "/login", locale })}?error=oauth`,
    });
    if (error) {
      fail(errorLabel);
      setPending(false);
    }
  }

  // The mark is pinned to the left, so the marks line up and every label stays centred.
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full"
      onClick={handleClick}
      pending={pending}
    >
      <ProviderMark provider={provider} />
      {label}
    </Button>
  );
}

/** Hidden: the button's text already names the provider. */
function ProviderMark({ provider }: { provider: SocialProvider }) {
  return (
    <svg
      className="absolute left-3 size-4"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {MARKS[provider]}
    </svg>
  );
}

const MARKS: Record<SocialProvider, ReactNode> = {
  google: (
    <>
      <path
        fill="#EA4335"
        d="M12 5.04c1.66 0 3.16.57 4.34 1.7l3.25-3.26C17.65 1.62 15.05.7 12 .7 7.36.7 3.36 3.34 1.4 7.2l3.79 2.94C6.13 7.27 8.85 5.04 12 5.04z"
      />
      <path
        fill="#34A853"
        d="M23.49 12.27c0-.86-.07-1.5-.22-2.16H12v3.92h6.55c-.13 1.07-.84 2.68-2.42 3.76l3.7 2.87c2.22-2.05 3.66-5.07 3.66-8.39z"
      />
      <path
        fill="#FBBC04"
        d="M5.19 14.14c-.21-.62-.32-1.28-.32-1.97 0-.69.11-1.35.31-1.97L1.4 7.26C.7 8.7.3 10.32.3 12.17c0 1.85.4 3.47 1.1 4.91l3.79-2.94z"
      />
      <path
        fill="#4285F4"
        d="M12 23.7c3.05 0 5.62-1 7.49-2.74l-3.7-2.87c-.99.69-2.32 1.18-3.79 1.18-3.15 0-5.87-2.23-6.81-5.1L1.4 17.08C3.36 20.94 7.36 23.7 12 23.7z"
      />
    </>
  ),
  // In the text's colour, as Apple's and GitHub's guidelines draw their marks on either theme.
  apple: (
    <path
      fill="currentColor"
      d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
    />
  ),
  github: (
    <path
      fill="currentColor"
      d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
    />
  ),
};
