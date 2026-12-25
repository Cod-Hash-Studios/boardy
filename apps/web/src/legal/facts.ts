import { legalFacts } from "./types";

/**
 * The legal pages' facts, filled in by whoever runs this copy of Boardy. A value in brackets is
 * still to be written: once `ships` is true, one left fails to compile. A vendor not used is
 * written `"not used"`, never left out.
 */
export const LEGAL_FACTS = legalFacts({
  ships: false,
  publisher: {
    name: "[Your company]",
    legalForm: "[legal form, share capital]",
    address: "[registered address]",
    registration: "[registration number]",
    vat: "[VAT number, or none]",
    director: "[who is responsible for the publication]",
    email: "[contact address]",
  },
  host: {
    name: "[your host]",
    address: "[its address]",
    country: "[its country]",
  },
  processors: {
    sentry: "not used",
    posthog: "not used",
    resend: {
      name: "Resend, Inc.",
      purpose: "email",
      countries: ["[Resend's sending region]"],
      retentionDays: "[Resend's email retention, in days]",
    },
    "object-storage": "not used",
    // Boardy calls no model: the agent is the person's own.
    "ai-assemblyai": "not used",
    "ai-openai-compatible": "not used",
    google: "not used",
    fcm: "not used",
    apple: "not used",
    github: "not used",
    expo: "not used",
  },
  retention: {
    logsDays: "[how long your logs are kept, in days]",
    backupsDays: "[how long your backups are kept, in days]",
  },
});
