import { type NotificationTypeSpec, notificationType } from "../../notification-entries";

/**
 * An address as a link carries it, in hexadecimal: a product's path refuses some escapes an address
 * could make (`isProductPath`), and these digits are none (`shareInviteOf` reads it back).
 */
export function inviteParam(email: string): string {
  return [...new TextEncoder().encode(email)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The address an `inviteParam` carries, or `undefined` for a value that is none. */
export function shareInviteOf(value: string | undefined): string | undefined {
  if (!value || value.length > 512 || !/^(?:[0-9a-f]{2})+$/.test(value)) return undefined;
  const bytes = Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  const email = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return email.includes("@") ? email : undefined;
}

export const ACCESS_NOTIFICATION_TYPES = {
  /**
   * SHR-13: someone who read a board by its public link asks to change it, to who may share it. Its
   * link opens the board's "Partager", the address filled in.
   */
  edit_request: notificationType({
    category: "activity",
    channels: { in_app: "on", email: "on" },
    params: { boardId: "id", person: "text", email: "text", board: "text" },
    link: ({ boardId, email }) => `/boards/${boardId}?share=${inviteParam(email)}`,
    copy: {
      fr: {
        label: "Demandes d'accès",
        description: "Quand quelqu'un demande à modifier un tableau que tu peux partager.",
        title: ({ person }) => `${person} demande à modifier un tableau`,
        body: ({ board, email }) =>
          `« ${board} », par ${email}. Ouvre « Partager » pour l'inviter.`,
      },
      en: {
        label: "Access requests",
        description: "When someone asks to change a board you can share.",
        title: ({ person }) => `${person} asks to change a board`,
        body: ({ board, email }) => `“${board}”, by ${email}. Open “Share” to invite them.`,
      },
    },
  }),
} as const satisfies Record<string, NotificationTypeSpec>;
