import {
  adminUsersFilters,
  adminUsersQuery,
  readAdminUsersParams,
} from "@app/data/modules/users/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { AdminUsersContent } from "@/modules/users/components/admin-users-content";
import { getServerUsers } from "@/modules/users/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "users" });
  return { title: t("title") };
}

/** The view comes from the URL, read as the table reads it, so a shared link or a reload keeps it. */
export default async function AdminUsersPage({
  searchParams,
}: {
  // Next passes an array for a repeated parameter.
  searchParams: Promise<{
    search?: string | string[];
    page?: string | string[];
    sort?: string | string[];
  }>;
}) {
  await requirePlatformAdminPage();
  const filters = adminUsersFilters(readAdminUsersParams(await searchParams));

  const state = await prefetch(async (queryClient, options) => {
    await queryClient.prefetchQuery(
      adminUsersQuery(filters, () => getServerUsers(filters, options.headers ?? {})),
    );
  });

  return (
    <Prefetched state={state}>
      <AdminUsersContent />
    </Prefetched>
  );
}
