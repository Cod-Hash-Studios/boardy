import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { PageBannerProvider } from "@/components/page-banner";
import { PrimitivesProvider } from "@/components/ui/csp";
import { ToastHost } from "@/components/ui/toast";
import { LeaveGuardProvider } from "@/components/unsaved-changes";
import "../globals.css";
import { ApiInit } from "@/components/api-init";
import { HydrationMark } from "@/components/hydration-mark";
import { SiteFooter } from "@/components/site-footer";
import { WebVitals } from "@/components/web-vitals";
import { publicEnv } from "@/config/env.public";
import { publicMessages } from "@/i18n/public-messages";
import { routing } from "@/i18n/routing";
import { isMacApp } from "@/lib/mac-app";
import { REQUEST_ID_HEADER } from "@/lib/request-headers";
import { PRESET_COOKIE, presetOf } from "@/lib/theme-preset";
import { IntlErrorProvider } from "@/providers/intl-provider";
import { QueryProvider } from "@/providers/query-provider";
import { ThemeProvider } from "@/providers/theme-provider";

// Self-hosted (OFL) so builds never depend on fonts.googleapis.com: Fontsource's
// Geist 5.3.0, variable on `wght`, split as Google Fonts splits it, with tabular
// figures (`tnum`, `apps/web/tests/theme.test.ts`). Its Latin file (29 KB) is
// preloaded, Boardy's face (`--font-face`, `globals.css`); the Central European
// one (ł ő ř š ž ą ę ğ ș) is fetched only by a page that draws one of its
// characters, which the `unicode-range` names. The Latin family has no fallback
// of its own, or the fallback would draw those characters before the second
// family is tried. Geist Mono sets code alone, so it is never preloaded. The font
// loader reads only literals: each range is written where it is used.
const geist = localFont({
  src: "../fonts/geist-latin.woff2",
  weight: "100 900",
  variable: "--font-geist",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const geistExtended = localFont({
  src: "../fonts/geist-latin-ext.woff2",
  weight: "100 900",
  variable: "--font-geist-ext",
  display: "swap",
  preload: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});
const geistMono = localFont({
  src: "../fonts/geist-mono-latin.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  display: "swap",
  preload: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta" });
  const app = publicEnv.appName;
  return {
    title: { default: t("title", { app }), template: `%s · ${app}` },
    description: t("description", { app }),
    metadataBase: new URL(publicEnv.appUrl),
    robots: { index: true, follow: true },
    icons: { icon: "/boardy.svg" },
  };
}

/** The root layout lives under `[locale]` so `<html lang>` matches the page. */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [messages, headerList, cookieStore] = await Promise.all([
    getMessages(),
    headers(),
    cookies(),
  ]);
  // Set per request by src/proxy.ts; next-themes needs it for its inline script.
  const nonce = headerList.get("x-nonce") ?? undefined;
  const requestId = headerList.get(REQUEST_ID_HEADER) ?? undefined;
  // The theme's preset, written on the server so the first paint is in it,
  // with no script (`lib/theme-preset.ts`); next-themes adds `dark` beside it.
  const preset = presetOf(cookieStore.get(PRESET_COOKIE)?.value);
  // The Mac app's own window, whose glass the page's frame lets through (`globals.css`).
  const macApp = isMacApp(headerList);

  return (
    <html
      lang={locale}
      className={`${geist.variable} ${geistExtended.variable} ${geistMono.variable}`}
      data-preset={preset}
      data-mac-app={macApp ? "" : undefined}
      // Next then jumps to the top between pages, where a page asks for a smooth scroll to
      // its own sections (`globals.css`, the legal table of contents).
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body className="antialiased">
        {/* `reportError` reads it, so a client error names the page load the API logged. */}
        {requestId && <meta name="request-id" content={requestId} />}
        <ThemeProvider nonce={nonce}>
          {/* The nonce on what Base UI injects; its popups portal to <body>,
              above the page's own stacking context (`isolate`, globals.css). */}
          <PrimitivesProvider nonce={nonce}>
            {/* The public domains only; every group but `(marketing)` sends the
              rest, and the time zone refresh, with `FullMessages`. */}
            <NextIntlClientProvider messages={publicMessages(messages)}>
              {/* `onError` is a function and cannot cross the RSC boundary, so the
                browser gets it from a client provider nested inside this one,
                which inherits everything else from the context above. */}
              <IntlErrorProvider>
                {/* The toaster, loaded on the first toast: one asked in a page's
                    first effect waits for it and is shown. */}
                <ToastHost />
                <QueryProvider>
                  <ApiInit />
                  <HydrationMark />
                  {/* The browser's own LCP, INP and CLS, sent once the consent says yes. */}
                  <WebVitals />
                  {/* The page's message; each route group's layout places it. */}
                  <PageBannerProvider>
                    <LeaveGuardProvider>{children}</LeaveGuardProvider>
                  </PageBannerProvider>
                  <SiteFooter analyticsKey={publicEnv.analytics.key} />
                </QueryProvider>
              </IntlErrorProvider>
            </NextIntlClientProvider>
          </PrimitivesProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
