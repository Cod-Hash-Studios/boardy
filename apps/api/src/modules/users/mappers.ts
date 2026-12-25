import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import { PLATFORM_ADMIN_ROLE, type UserRole } from "@app/types/modules/auth/enums";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { isPlatformAdmin } from "@app/utils/roles";
import type { ProfileRow } from "./queries";

export function toUserProfileDTO(
  row: ProfileRow,
  activeOrganizationId: string | null,
): UserProfileDTO {
  const role: UserRole = isPlatformAdmin(row.role) ? PLATFORM_ADMIN_ROLE : "user";
  const locale: Locale = (LOCALES as readonly string[]).includes(row.locale)
    ? (row.locale as Locale)
    : DEFAULT_LOCALE;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    image: row.image,
    emailVerified: row.emailVerified,
    role,
    locale,
    activeOrganizationId,
    createdAt: row.createdAt.toISOString(),
    revision: row.revision,
  };
}
