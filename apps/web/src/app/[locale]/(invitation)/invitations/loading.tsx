import { getTranslations } from "next-intl/server";
import { HeaderSkeleton, Loading, RowsSkeleton } from "@/components/skeletons";

/**
 * The invitations' wait: the page's header, then its rows.
 * A `loading.tsx` flushes a 200 before the page runs, so a later `notFound()` keeps that status.
 * Never put one above a route whose 404 comes from `notFound()`.
 */
export default async function InvitationsLoading() {
  const t = await getTranslations("common");
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-(--spacing-page) py-10">
      <Loading label={t("loading")} className="flex flex-col gap-(--spacing-section)">
        <HeaderSkeleton />
        <RowsSkeleton />
      </Loading>
    </main>
  );
}
