/**
 * The addresses of the French interface, removed on 2026-12-27: people hold links to them (a board, an
 * invitation, a published prototype), and an installed desktop app still opens `/fr`. Each French page,
 * and the English page its content moved to. A record, never a list to extend: a page made since has no
 * French address. `next.config.ts` answers each with a permanent redirect, which keeps the query.
 */
export const FRENCH_ADDRESSES = [
  ["/", "/"],
  ["/compte", "/account"],
  ["/admin", "/admin"],
  ["/admin/annonces", "/admin/notifications"],
  ["/admin/annonces/nouvelle", "/admin/notifications/new"],
  ["/admin/statistiques", "/admin/stats"],
  ["/admin/utilisateurs", "/admin/users"],
  ["/admin/annonces/[id]/modifier", "/admin/notifications/[id]/edit"],
  ["/app/delete-account", "/app/delete-account"],
  ["/tableaux/[boardId]", "/boards/[boardId]"],
  ["/tableaux/[boardId]/composants", "/boards/[boardId]/components"],
  ["/tableaux/[boardId]/dev", "/boards/[boardId]/dev"],
  ["/tableaux/[boardId]/jouer", "/boards/[boardId]/play"],
  ["/tableaux/[boardId]/releve", "/boards/[boardId]/survey"],
  ["/cookies", "/cookies"],
  ["/dashboard", "/dashboard"],
  ["/suppression-du-compte", "/delete-account"],
  ["/desktop/authorize", "/desktop/authorize"],
  ["/dev-login", "/dev-login"],
  ["/telechargement", "/download"],
  ["/invitations/[id]", "/invitations/[id]"],
  ["/kit", "/kit"],
  ["/mentions-legales", "/legal"],
  ["/connexion", "/login"],
  ["/rien-d-ouvert", "/nothing-open"],
  ["/notifications", "/notifications"],
  ["/notifications/unsubscribe", "/notifications/unsubscribe"],
  ["/oauth/authorize", "/oauth/authorize"],
  ["/avis/[token]", "/opinion/[token]"],
  ["/organisation", "/organization"],
  ["/p/[token]", "/p/[token]"],
  ["/confidentialite", "/privacy"],
  ["/projets/[projectId]", "/projects/[projectId]"],
  ["/recents", "/recents"],
  ["/parametres", "/settings"],
  ["/parametres/activite", "/settings/activity"],
  ["/parametres/agents", "/settings/agents"],
  ["/parametres/archives", "/settings/archives"],
  ["/parametres/membres", "/settings/members"],
  ["/parametres/notifications", "/settings/notifications"],
  ["/parametres/organisation", "/settings/organization"],
  ["/parametres/preferences", "/settings/preferences"],
  ["/parametres/profil", "/settings/profile"],
  ["/partage/[token]", "/shared/[token]"],
  ["/partage/[token]/jouer", "/shared/[token]/play"],
  ["/conditions", "/terms"],
  ["/bienvenue", "/welcome"],
  ["/admin/annonces/[id]", "/admin/notifications/[id]"],
] as const satisfies readonly (readonly [french: `/${string}`, english: `/${string}`])[];

/** `/tableaux/[boardId]` as a redirect of Next.js spells it: `/tableaux/:boardId`. */
const pattern = (path: string) => path.replace(/\[(\w+)\]/g, ":$1");

const under = (path: string) => (path === "/" ? "/fr" : `/fr${path}`);

/**
 * Under `/fr`, a page answers by its French path and by its English one, which the desktop app wrote
 * after the prefix (`/fr/boards/…`). A French path with no prefix led to its page too. Every
 * destination starts by a path written here, so none leaves the product, and a parameter takes one
 * segment. A fixed path stands before the parameter that would take it.
 */
export const FRENCH_REDIRECTS = [
  ...new Map(
    [
      // The onboarding's own name, which a notification's link may hold.
      ["/fr/onboarding", "/welcome"] as const,
      ...FRENCH_ADDRESSES.flatMap(([french, english]) => [
        [under(french), english] as const,
        [under(english), english] as const,
        ...(french === english ? [] : [[french, english] as const]),
      ]),
    ].map(([source, destination]) => [pattern(source), pattern(destination)]),
  ),
].map(([source, destination]) => ({ source, destination, permanent: true }));
