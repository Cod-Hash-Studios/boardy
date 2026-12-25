import { type NotificationTypeSpec, notificationType } from "../../notification-entries";

export const COMMENTS_NOTIFICATION_TYPES = {
  /** An answer in a thread, to those who wrote in it before (CMT-03). */
  comment_reply: notificationType({
    category: "activity",
    channels: { in_app: "on", email: "on" },
    params: { boardId: "id", author: "text", screen: "text" },
    link: ({ boardId }) => `/boards/${boardId}`,
    copy: {
      fr: {
        label: "Réponses à mes commentaires",
        description: "Quand quelqu'un répond dans un fil où tu as écrit.",
        title: ({ author }) => `${author} a répondu à ton commentaire`,
        body: ({ screen }) => `Sur l'écran « ${screen} ».`,
      },
      en: {
        label: "Replies to my comments",
        description: "When someone answers in a thread you wrote in.",
        title: ({ author }) => `${author} replied to your comment`,
        body: ({ screen }) => `On the screen “${screen}”.`,
      },
    },
  }),
} as const satisfies Record<string, NotificationTypeSpec>;
