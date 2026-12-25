import { isPlatformAdmin } from "@app/utils/roles";
import { notFound } from "next/navigation";
import { getServerSession } from "@/lib/auth/session";

/**
 * The operator area. Its pages stand in the app's shell as any other, the
 * sidebar's "Administration" group naming the area and the way back. The
 * check is a backstop only: `notFound()` from a layout leaves the status at 200,
 * so each page also calls `requirePlatformAdminPage()`. A 404, not a 403, hides that the area exists.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerSession();
  if (!isPlatformAdmin(user?.role)) notFound();
  return children;
}
