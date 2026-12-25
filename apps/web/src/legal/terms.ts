import type { Locale } from "@app/types";
import type { Terms } from "./types";

/**
 * The terms of whoever runs this copy of Boardy: a draft to start from, never legal advice. What
 * stands in brackets is yours to write, and the whole is to be read by a lawyer before you ship.
 */
export const TERMS: Record<Locale, Terms> = {
  fr: [
    {
      heading: "Qui nous sommes",
      paragraphs: [
        "Ce service est exploité par [l'exploitant : son nom, sa forme, son adresse, son immatriculation] (« nous »). Pour nous écrire : [adresse de contact].",
        "Ces conditions s'appliquent dès que vous créez un compte ou que vous ouvrez un projet ou un tableau partagé avec vous. Si vous utilisez Boardy pour votre employeur ou pour un client, vous confirmez que vous avez le droit de l'engager.",
      ],
    },
    {
      heading: "Le service",
      paragraphs: [
        "Boardy est un tableau de maquettes. Chaque écran est une vraie page HTML écrite par un agent ; vous et votre équipe rangez les écrans, les commentez et les lancez comme un prototype.",
        "Le service est en bêta. Il change souvent : une fonction peut évoluer ou disparaître, et des interruptions sont possibles. Quand un changement vous retire quelque chose d'important, nous vous prévenons avant.",
      ],
    },
    {
      heading: "Votre compte",
      paragraphs: [
        "Vous vous connectez avec un code reçu par e-mail, ou avec Google ou GitHub. Il n'y a pas de mot de passe : celui qui lit votre boîte mail entre dans votre compte, alors protégez-la.",
        "Un compte est personnel. Vous devez avoir l'âge de conclure un contrat dans votre pays, et les informations que vous donnez doivent être exactes.",
      ],
    },
    {
      heading: "Organisations, membres et invités",
      paragraphs: [
        "Une organisation appartient à ses propriétaires. Ils décident qui y entre, avec quel rôle, et ce qui est partagé avec des invités. Un invité ne voit que le projet ou le tableau partagé avec lui.",
        "Rien n'est public par défaut : un projet, un tableau ou un prototype ne s'ouvre que pour les membres et les invités, une fois connectés. Trois liens font exception, tant que celui qui les a créés ne les retire pas : le lien public d'un tableau, qui le montre à qui le possède, le lien d'une maquette publiée, qui la fait essayer à qui le possède, et le lien d'un client.",
        "Le lien d'un client lui montre des propositions sans compte, pour qu'il dise laquelle il préfère et pourquoi. Nous gardons, avec le tableau, le nom que le membre a donné au lien et ce que le client écrit, pour l'équipe qui l'a interrogé ; les deux s'effacent avec les propositions ou le tableau. Un lien fermé par lequel rien n'a été dit s'efface au bout de 30 jours. Le client peut demander que son nom et ses mots soient effacés avant, à cette équipe ou à [adresse de contact].",
      ],
    },
    {
      heading: "Vos contenus",
      paragraphs: [
        "Vos écrans, vos fichiers, vos commentaires et vos logos restent à vous, ou à votre organisation. Vous nous donnez seulement le droit de les héberger, de les copier pour les sauvegardes et de les montrer aux personnes à qui vous les ouvrez, tant que vous utilisez le service.",
        "Nous ne vendons pas vos contenus et nous ne nous en servons pas pour entraîner un modèle d'IA.",
        "Vous répondez de ce que vous y mettez : vous avez les droits sur ces contenus, et vous n'y placez ni mot de passe, ni clé d'accès, ni donnée personnelle dont vous n'avez pas besoin.",
      ],
    },
    {
      heading: "Les agents",
      paragraphs: [
        "Boardy n'appelle aucun modèle d'IA. Les agents que vous reliez (Claude Code, Cursor, Codex ou un autre) sont les vôtres : ils agissent en votre nom, dans la limite de ce que vous leur ouvrez, et ce qu'ils font est considéré comme fait par vous.",
        "Le fournisseur de votre agent a ses propres conditions. Ce que votre agent lui envoie depuis vos tableaux ne dépend pas de nous.",
        "Le secret d'un lien d'agent vaut un mot de passe. Gardez-le pour vous, et retirez le lien au moindre doute.",
      ],
    },
    {
      heading: "Ce qui est interdit",
      paragraphs: [
        "Vous n'utilisez pas Boardy pour héberger un contenu illégal, un logiciel malveillant ou une page faite pour tromper quelqu'un en imitant une marque ou une personne. Maquetter l'interface d'un client reste bien sûr l'usage normal.",
        "Vous ne contournez pas les limites du service, vous ne le surchargez pas volontairement, vous ne testez pas sa sécurité sans notre accord écrit et vous ne revendez pas son accès.",
        "Nous pouvons retirer un contenu ou suspendre un compte qui enfreint ces règles. Nous vous prévenons d'abord, sauf urgence ou obligation légale.",
      ],
    },
    {
      heading: "Une bêta gratuite, avec des limites",
      paragraphs: [
        "La bêta est gratuite. Chaque organisation est limitée à 5 000 écrans et 5 Go de fichiers ; nous pouvons revoir ces deux chiffres en vous prévenant.",
        "Si une offre payante arrive, nous vous prévenons au moins 60 jours avant, et rien ne devient payant sans votre accord. Vous gardez l'accès à vos tableaux et vous pouvez les emporter : ce sont des fichiers HTML.",
      ],
    },
    {
      heading: "Suppression et conservation",
      paragraphs: [
        "Ce que vous supprimez, vous, un membre ou un agent, reste 30 jours dans les archives de l'organisation, puis en sort : seules les versions que vous avez nommées le gardent encore, tant qu'elles existent. Un propriétaire ou un administrateur peut l'effacer partout et tout de suite, versions comprises, et supprimer une organisation efface tout de suite ce qu'elle contient. Les versions automatiques d'un tableau sont gardées 30 jours, celles que vous nommez aussi longtemps que le tableau.",
        "Vous pouvez supprimer votre compte à tout moment depuis vos réglages. La politique de confidentialité dit ce qui est effacé, ce qui est gardé et pendant combien de temps.",
      ],
    },
    {
      heading: "Disponibilité et responsabilité",
      paragraphs: [
        "Nous faisons de notre mieux pour que Boardy reste disponible et que vos contenus soient sauvegardés, mais une bêta gratuite est fournie en l'état, sans garantie de disponibilité ni de résultat. Gardez une copie de ce qui compte pour vous.",
        "Dans la limite de ce que la loi permet, notre responsabilité se limite aux dommages directs et prévisibles. Rien dans ces conditions n'écarte ce que la loi interdit d'écarter, notamment les droits que vous tenez de votre qualité de consommateur.",
      ],
    },
    {
      heading: "Partir, ou la fin du service",
      paragraphs: [
        "Vous pouvez partir quand vous voulez, en supprimant votre compte ou votre organisation.",
        "Si nous arrêtons Boardy, nous vous prévenons au moins 60 jours avant, et vous pouvez récupérer vos contenus pendant ce délai.",
      ],
    },
    {
      heading: "Quand ces conditions changent",
      paragraphs: [
        "Nous vous prévenons par e-mail au moins 30 jours avant un changement important. Si vous continuez d'utiliser Boardy après cette date, vous acceptez la nouvelle version ; sinon vous pouvez partir avec vos contenus.",
      ],
    },
    {
      heading: "Droit applicable",
      paragraphs: [
        "[À arrêter avec l'avocat avant la mise en production : le droit applicable et les tribunaux compétents. Proposition : le droit de l'Angleterre et du pays de Galles, sans priver un consommateur de la protection que lui donne la loi de son pays de résidence.]",
      ],
    },
  ],
  en: [
    {
      heading: "Who we are",
      paragraphs: [
        "This service is run by [the operator: name, legal form, address, registration] (“we”). To write to us: [contact address].",
        "These terms apply as soon as you create an account or open a project or a board shared with you. If you use Boardy for your employer or for a client, you confirm that you may commit them.",
      ],
    },
    {
      heading: "The service",
      paragraphs: [
        "Boardy is a board of mockups. Each screen is a real HTML page written by an agent; you and your team arrange the screens, comment on them and play them as a prototype.",
        "The service is in beta. It changes often: a feature may evolve or go away, and interruptions may happen. When a change takes something important away from you, we tell you first.",
      ],
    },
    {
      heading: "Your account",
      paragraphs: [
        "You sign in with a code sent to your email address, or with Google or GitHub. There is no password: whoever reads your mailbox gets into your account, so protect it.",
        "An account is personal. You must be old enough to enter into a contract in your country, and what you tell us must be accurate.",
      ],
    },
    {
      heading: "Organizations, members and guests",
      paragraphs: [
        "An organization belongs to its owners. They decide who joins it, with which role, and what is shared with guests. A guest sees only the project or the board shared with them.",
        "Nothing is public by default: a project, a board or a prototype opens only for members and guests, once signed in. Three links are the exception, until whoever made them takes them back: a board's public link, which shows it to anyone holding it, a published prototype's link, which lets anyone holding it try it, and a client's link.",
        "A client's link shows them proposals without an account, for them to say which they prefer and why. We keep the name the member gave the link and what the client writes, with the board, for the team that asked; both are erased with the proposals or the board. A closed link through which nothing was said is erased after 30 days. The client may ask for their name and words to be erased sooner, from that team or at [contact address].",
      ],
    },
    {
      heading: "Your content",
      paragraphs: [
        "Your screens, files, comments and logos stay yours, or your organization's. You give us only the right to host them, to copy them for backups and to show them to the people you open them to, for as long as you use the service.",
        "We do not sell your content and we do not use it to train an AI model.",
        "You answer for what you put there: you hold the rights to it, and you put in it no password, no access key and no personal data you do not need.",
      ],
    },
    {
      heading: "Agents",
      paragraphs: [
        "Boardy calls no AI model. The agents you link (Claude Code, Cursor, Codex or another) are yours: they act in your name, within what you open to them, and what they do counts as done by you.",
        "Your agent's vendor has its own terms. What your agent sends it from your boards is not in our hands.",
        "An agent link's secret is worth a password. Keep it to yourself, and withdraw the link at the slightest doubt.",
      ],
    },
    {
      heading: "What is not allowed",
      paragraphs: [
        "You do not use Boardy to host illegal content, malicious software or a page made to deceive someone by imitating a brand or a person. Mocking up a client's interface is of course the normal use.",
        "You do not work around the service's limits, overload it on purpose, test its security without our written agreement, or resell access to it.",
        "We may remove content or suspend an account that breaks these rules. We tell you first, unless it is urgent or the law requires otherwise.",
      ],
    },
    {
      heading: "A free beta, with limits",
      paragraphs: [
        "The beta is free. Each organization is limited to 5,000 screens and 5 GB of files; we may revise both figures, and we tell you when we do.",
        "If a paid offer comes, we tell you at least 60 days before, and nothing becomes paid without your agreement. You keep access to your boards and you can take them away: they are HTML files.",
      ],
    },
    {
      heading: "Deletion and retention",
      paragraphs: [
        "What you, a member or an agent deletes stays 30 days in the organization's archives, then leaves them: only the versions you named still hold it, for as long as they exist. An owner or an admin may erase it everywhere at once, versions included, and deleting an organization erases at once what it holds. A board's automatic versions are kept 30 days, the ones you name as long as the board.",
        "You can delete your account at any time from your settings. The privacy policy says what is erased, what is kept and for how long.",
      ],
    },
    {
      heading: "Availability and liability",
      paragraphs: [
        "We do our best to keep Boardy available and your content backed up, but a free beta is provided as it is, with no guarantee of availability or of result. Keep a copy of what matters to you.",
        "As far as the law allows, our liability is limited to direct and foreseeable damage. Nothing in these terms sets aside what the law forbids setting aside, in particular the rights you hold as a consumer.",
      ],
    },
    {
      heading: "Leaving, or the end of the service",
      paragraphs: [
        "You can leave whenever you want, by deleting your account or your organization.",
        "If we stop Boardy, we tell you at least 60 days before, and you can take your content away during that time.",
      ],
    },
    {
      heading: "When these terms change",
      paragraphs: [
        "We tell you by email at least 30 days before an important change. If you keep using Boardy after that date, you accept the new version; otherwise you can leave with your content.",
      ],
    },
    {
      heading: "Governing law",
      paragraphs: [
        "[To be settled with the lawyer before the product ships: the governing law and the courts. Proposed: the law of England and Wales, without depriving a consumer of the protection the law of their country of residence gives them.]",
      ],
    },
  ],
};
