import { readLibraryParams } from "@app/data/modules/library/params";
import { libraryQuery } from "@app/data/modules/library/queries";
import type { UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { LibraryContent } from "./_components/library-content";

/** Kept by the browser this long: opened again, it shows at once. The library changes with a release. */
export const unstable_dynamicStaleTime = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "library" });
  return { title: t("title") };
}

/** LIB-20: the wall as its address asks for it, there with the page. */
export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, UrlParam>>;
}) {
  const asked = await searchParams;
  const { sought } = readLibraryParams((name) => asked[name]);
  const state = await prefetchInOrganization((queryClient, options, organizationId) =>
    Promise.all([
      queryClient.prefetchQuery(libraryQuery(organizationId, sought, options)),
      // All of them too: what types there are, and one opened by its link, out of what is asked.
      Object.keys(sought).length > 0
        ? queryClient.prefetchQuery(libraryQuery(organizationId, {}, options))
        : null,
    ]),
  );
  return (
    <Prefetched state={state}>
      <LibraryContent />
    </Prefetched>
  );
}
