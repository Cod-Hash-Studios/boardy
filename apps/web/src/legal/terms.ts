import type { Locale } from "@app/types";
import type { Terms } from "./types";

/**
 * The terms of whoever runs this copy of Boardy: a draft to start from, never legal advice. What
 * stands in brackets is yours to write, and the whole is to be read by a lawyer before you ship.
 */
export const TERMS: Record<Locale, Terms> = {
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
