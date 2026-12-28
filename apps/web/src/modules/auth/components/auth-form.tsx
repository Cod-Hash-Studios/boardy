"use client";

import { digits, LIMITS } from "@app/types";
import { SECOND, secondsOf } from "@app/utils/time";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, formStateNow, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { StartupScreen } from "@/components/startup-screen";
import { Button } from "@/components/ui/button";
import { CodeSlots } from "@/components/ui/code-slots";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";
import { countEvent } from "@/lib/analytics/door";
import { emailOtp, signIn } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";
import { useValidationMessages } from "@/lib/validation";
import type { SocialProvider } from "../social-providers";
import { SIGN_IN_PATTERN, SocialButton } from "./social-button";
import "./sign-in.css";

type Stage = "email" | "code";
const WITH = { google: "withGoogle", apple: "withApple", github: "withGitHub" } as const;
const RESEND_DELAY = 30 * SECOND;
const WHOLE_CODE = digits(LIMITS.signInCodeDigits);

interface AuthFormProps {
  /** The social sign-ins offered, in order, under the address and its « or » (`AUTH · Sign in`); none hides the « or » too. */
  providers: readonly SocialProvider[];
  /** Same-origin path to return to after sign-in, already validated. */
  next: string | null;
  /** What stands over the address, in place of the page's own title. */
  heading?: ReactNode;
  /**
   * Opens the page they were going to, as a whole document: the router keeps the pages it showed, and
   * those of who was signed in here before must not open for who signs in now. A test records it.
   */
  load?: (path: string) => void;
  /** AUTH-09: the address the followed email's link was sent to, resolved by the server from its token. */
  email?: string;
}

/**
 * Sign-in and sign-up are one flow: an email receives a code, and the first use creates the account,
 * which the onboarding names next (ONB-01).
 */
export function AuthForm({
  providers,
  next,
  heading,
  email: linked,
  load = (path) => window.location.assign(path),
}: AuthFormProps) {
  const t = useTranslations("auth");
  const tErrors = useTranslations("auth.errors");
  const locale = useAppLocale();
  const [stage, setStage] = useState<Stage>("email");
  // Signed in, the app shell loads behind the start-up screen until the next page replaces it.
  const [starting, setStarting] = useState(false);
  const [email, setEmail] = useState("");
  // A time, not a tick count: a background tab runs its timers late.
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);
  const resendIn = Math.max(0, Math.ceil(secondsOf(resendAt - now)));
  // The ref stops a second click in the same tick; the state disables the button.
  const resending = useRef(false);
  const [resendPending, setResendPending] = useState(false);

  useEffect(() => {
    if (resendAt <= now) return;
    const id = setTimeout(() => setNow(Date.now()), SECOND);
    return () => clearTimeout(id);
  }, [resendAt, now]);

  const v = useValidationMessages();
  const emailSchema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email(v.email)),
  });
  const codeSchema = z.object({ code: z.string().regex(WHOLE_CODE, v.code) });
  const emailForm = useAppForm<z.infer<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    // AUTH-09: the address the followed link was mailed to, when the server resolved it.
    defaultValues: { email: linked ?? "" },
  });
  const codeForm = useAppForm<z.infer<typeof codeSchema>>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: "" },
  });

  // Back from the code step, the focus goes to the email field, or it would fall to <body>.
  const backToEmail = useRef(false);
  useEffect(() => {
    if (stage !== "email" || !backToEmail.current) return;
    backToEmail.current = false;
    emailForm.setFocus("email");
  }, [stage, emailForm]);
  function changeEmail() {
    backToEmail.current = true;
    setStage("email");
  }

  const say = useOutcome();

  /** Throws a refusal for `say()` to place. */
  async function sendCode(address: string) {
    unwrap(await emailOtp.sendVerificationOtp({ email: address, type: "sign-in" }));
    const sentAt = Date.now();
    setNow(sentAt);
    setResendAt(sentAt + RESEND_DELAY);
  }

  async function onEmailSubmit(values: z.infer<typeof emailSchema>) {
    const address = values.email.trim().toLowerCase();
    // Counts returning people too: the page cannot tell them apart before the code.
    countEvent("sign_up_started", SIGN_IN_PATTERN);
    const sent = await say(sendCode(address), {
      done: t("codeSent", { email: address }),
      form: emailForm,
      fields: { email: "email" },
    });
    if (!sent) return;
    setEmail(address);
    setStage("code");
  }

  async function resend() {
    if (resending.current) return;
    resending.current = true;
    setResendPending(true);
    try {
      await say(sendCode(email), {
        done: t("codeSent", { email }),
        form: codeForm,
        fields: { code: "code" },
      });
    } finally {
      resending.current = false;
      setResendPending(false);
    }
  }

  // A whole code submits itself, once, on the change that completes it.
  // A refused code left in place is not sent again until it changes.
  function submitWhole(code: string, form: HTMLFormElement | null) {
    if (!WHOLE_CODE.test(code) || formStateNow(codeForm).isSubmitting) return;
    form?.requestSubmit();
  }

  async function onCodeSubmit(values: z.infer<typeof codeSchema>) {
    const signedIn = await say(
      (async () => unwrap(await signIn.emailOtp({ email, otp: values.code })))(),
      { form: codeForm, fields: { code: "code" }, clear: true },
    );
    if (!signedIn) return;
    setStarting(true);
    load(next ?? getPathname({ href: "/dashboard", locale }));
  }

  if (starting) return <StartupScreen label={t("starting")} />;

  if (stage === "code") {
    return (
      <div className="flex flex-col gap-6">
        <SignInTitle title={t("codeTitle")} />
        <Form
          form={codeForm}
          onSubmit={onCodeSubmit}
          guard={false}
          className="flex flex-col gap-(--spacing-form)"
        >
          <FormField
            control={codeForm.control}
            name="code"
            label={t("codeLabel")}
            // As the description, a screen reader reads it with the field.
            description={t("codeHint", {
              email,
              digits: LIMITS.signInCodeDigits,
              minutes: LIMITS.signInCodeMinutes,
            })}
          >
            {(field, props) => (
              <CodeSlots
                {...field}
                {...props}
                length={LIMITS.signInCodeDigits}
                onChange={(code, form) => {
                  // A digit typed past a whole code cuts back to the same value, so nothing is resent.
                  const changed = code !== field.value;
                  field.onChange(code);
                  if (changed) submitWhole(code, form);
                }}
                autoFocus
              />
            )}
          </FormField>
          <FormSubmit className="self-stretch">
            {codeForm.formState.isSubmitting ? t("verifying") : t("verifyCode")}
          </FormSubmit>
          <div className="flex justify-between type-body">
            <Button type="button" variant="ghost" size="sm" onClick={changeEmail}>
              {t("changeEmail")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              pending={resendIn > 0 || resendPending}
              onClick={() => void resend()}
            >
              {resendIn > 0 ? t("resendIn", { seconds: resendIn }) : t("resend")}
            </Button>
          </div>
        </Form>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {heading ?? <SignInTitle title={t("title")} />}
      <Form form={emailForm} onSubmit={onEmailSubmit} guard={false} className="mt-3">
        <FormField
          control={emailForm.control}
          name="email"
          label={<span className="sr-only">{t("emailLabel")}</span>}
        >
          {(field, props) => (
            <span className="sign-in-field">
              <Input
                {...field}
                {...props}
                type="email"
                autoComplete="email"
                placeholder={t("emailPlaceholder")}
              />
              {/* Active from the start: a click checks the address and says what is wrong under it. */}
              <Hint label={t("sendCode")}>
                <FormSubmit aria-label={t("sendCode")}>
                  <ArrowUp aria-hidden="true" />
                </FormSubmit>
              </Hint>
            </span>
          )}
        </FormField>
      </Form>
      {providers.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {providers.map((provider) => (
            <SocialButton
              key={provider}
              provider={provider}
              label={t(WITH[provider])}
              errorLabel={tErrors("oauth")}
              next={next}
            />
          ))}
        </div>
      )}
      <p className="type-body text-center text-balance text-muted-foreground">{t("subtitle")}</p>
    </div>
  );
}

/** The sign-in's one title, over its one field. */
export function SignInTitle({ title }: { title: string }) {
  return <h1 className="sign-in-title">{title}</h1>;
}
