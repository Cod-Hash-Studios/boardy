import { DesktopHandOff } from "@/components/desktop-hand-off";
import { InOrganization } from "@/components/shown-organization";
import { getServerPlace } from "@/lib/auth/organization";

/**
 * Every page of a board shows in the organization the board is in (decision 0039), whatever the page
 * reads and however it is reached: a link, Back or Forward. A board they may not open is its page's
 * own 404.
 */
export default async function BoardPagesLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ boardId: string }>;
}) {
  const organizationId = await getServerPlace("board", (await params).boardId);
  return organizationId ? (
    <InOrganization id={organizationId}>
      <DesktopHandOff />
      {children}
    </InOrganization>
  ) : (
    children
  );
}
