"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { emailOtp, signIn } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";
import type { DemoPeople, DemoRole } from "../demo-people";

interface DevSignInProps {
  people: DemoPeople;
  /** `PublicConfigDTO.auth.testCode`. */
  code: string;
}

/** Each demo person signed in by one click, through the email-code flow every person takes. */
export function DevSignIn({ people, code }: DevSignInProps) {
  const t = useTranslations("auth.devLogin");
  const say = useOutcome();
  const router = useRouter();
  // The ref stops a second click in the same tick; the state shows which one runs.
  const busy = useRef(false);
  const [pending, setPending] = useState<DemoRole | null>(null);

  async function signInAs(role: DemoRole) {
    if (busy.current) return;
    busy.current = true;
    setPending(role);
    const { email } = people[role];
    const signed = await say(
      (async () => {
        unwrap(await emailOtp.sendVerificationOtp({ email, type: "sign-in" }));
        return unwrap(await signIn.emailOtp({ email, otp: code }));
      })(),
    );
    if (!signed) {
      busy.current = false;
      setPending(null);
      return;
    }
    router.push("/dashboard");
  }

  return (
    <ul className="flex flex-col gap-(--spacing-form)">
      {(Object.keys(people) as DemoRole[]).map((role) => (
        <li key={role} className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <span className="type-body-strong">{people[role].name}</span>
            <span className="text-muted-foreground type-caption">
              {t(`roles.${role}`)} · <span className="break-all">{people[role].email}</span>
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            pending={pending === role}
            onClick={() => void signInAs(role)}
            aria-label={t("signInAs", { name: people[role].name })}
          >
            {t("signIn")}
          </Button>
        </li>
      ))}
    </ul>
  );
}
