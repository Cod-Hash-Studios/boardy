import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ShownOrganization } from "@app/data/hooks/shown-organization";
import { ROOT } from "@app/tooling/lib";
import type { Locale } from "@app/types";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getDefaultNormalizer, type RenderResult, render } from "@testing-library/react";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { type AbstractIntlMessages, createTranslator, NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { PageBanner, PageBannerProvider } from "@/components/page-banner";
import { Toaster } from "@/components/ui/toaster";
import { LeaveGuardProvider } from "@/components/unsaved-changes";
import { messageFiles } from "@/i18n/domains";
import { formats } from "@/i18n/formats";
import { TEST_LOCALE, testQueryClient } from "./fixtures";

/** Loads the messages as `src/i18n/request.ts` does, one namespace per domain file. */
function messages(locale: Locale): AbstractIntlMessages {
  return Object.fromEntries(
    messageFiles([locale]).map(({ domain, path }) => [
      domain,
      JSON.parse(readFileSync(join(ROOT, path), "utf8")),
    ]),
  );
}

/**
 * Reads copy from the message files, so rewording a label does not break a test.
 * A missing key throws. Keys are untyped because the messages load at run time.
 */
export function messageOf(
  locale: Locale = TEST_LOCALE,
): (key: string, values?: Record<string, string | number>) => string {
  const translate = createTranslator({
    locale,
    messages: messages(locale),
    formats,
    timeZone: "UTC",
    onError: (error) => {
      throw error;
    },
  });
  return (key, values) => translate(key as never, values as never);
}

/**
 * Testing Library collapses a node's non-breaking spaces but not the given string, so copy that holds one never matches.
 * Usage: `findByText(t(key), asWritten)`.
 */
export const asWritten = { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) };

export type RouterCall = { method: "push" | "replace" | "refresh" | "back"; href?: string };

/** Records navigations and goes nowhere. Whether they land is the end-to-end suite's job. */
function routerStub(calls: RouterCall[]): AppRouterInstance {
  return {
    push: (href) => void calls.push({ method: "push", href }),
    replace: (href) => void calls.push({ method: "replace", href }),
    refresh: () => void calls.push({ method: "refresh" }),
    back: () => void calls.push({ method: "back" }),
    forward: () => {},
    prefetch: () => {},
    bfcacheId: "_b_0_",
  };
}

type ProvidersProps = {
  router: AppRouterInstance;
  pathname: string;
  searchParams: URLSearchParams;
  queryClient: QueryClient;
  locale: Locale;
  messages: AbstractIntlMessages;
  now: Date | undefined;
  timeZone: string;
  shown: string | undefined;
  /** Rendered inside the toaster's provider: a probe of its queue. */
  inToaster?: ReactNode;
  children?: ReactNode;
};

function Providers({
  router,
  pathname,
  searchParams,
  queryClient,
  locale,
  messages,
  now,
  timeZone,
  shown,
  inToaster,
  children,
}: ProvidersProps) {
  return (
    <AppRouterContext.Provider value={router}>
      <PathnameContext.Provider value={pathname}>
        <SearchParamsContext.Provider value={searchParams}>
          <QueryClientProvider client={queryClient}>
            <NextIntlClientProvider
              locale={locale}
              messages={messages}
              formats={formats}
              timeZone={timeZone}
              now={now}
              onError={(error) => {
                throw error;
              }}
            >
              <Toaster>{inToaster}</Toaster>
              <PageBannerProvider>
                <PageBanner />
                <ShownOrganization value={shown}>
                  <LeaveGuardProvider>{children}</LeaveGuardProvider>
                </ShownOrganization>
              </PageBannerProvider>
            </NextIntlClientProvider>
          </QueryClientProvider>
        </SearchParamsContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}

/**
 * Renders with what the app's layouts provide, including the toaster and the page banner.
 * A missing message throws, as outside production (`src/i18n/on-error.ts`).
 * `timeZone` is the app's zone. The device's zone is pinned apart in `tests/setup.ts`.
 */
export function renderWithProviders(
  ui: ReactNode,
  {
    locale = TEST_LOCALE,
    queryClient = testQueryClient(),
    pathname = `/${locale}`,
    search = "",
    now,
    timeZone = "UTC",
    shown,
    inToaster,
  }: {
    locale?: Locale;
    queryClient?: QueryClient;
    pathname?: string;
    search?: string;
    now?: Date;
    timeZone?: string;
    /** The organization the page shows, as the `(app)` layout gives it; none given, it is a page out of the app. */
    shown?: string;
    /** Rendered inside the toaster's provider (`Toast.useToastManager()`). */
    inToaster?: ReactNode;
  } = {},
  // Named, not inferred: the inferred type would name a `pretty-format` the install does not hoist.
): RenderResult & { queryClient: QueryClient; router: RouterCall[] } {
  const router: RouterCall[] = [];
  const routerInstance = routerStub(router);
  const searchParams = new URLSearchParams(search);
  const localeMessages = messages(locale);
  const providers: ProvidersProps = {
    router: routerInstance,
    pathname,
    searchParams,
    queryClient,
    locale,
    messages: localeMessages,
    now,
    timeZone,
    shown,
    inToaster,
  };
  const wrap = (tree: ReactNode) => <Providers {...providers}>{tree}</Providers>;
  const result = render(wrap(ui));
  return {
    ...result,
    rerender: (tree: ReactNode) => result.rerender(wrap(tree)),
    queryClient,
    router,
  };
}
