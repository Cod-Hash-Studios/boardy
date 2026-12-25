/** A link's lengths, read by the API and the settings page alike. */
export const AGENT_LINK_LIMITS = {
  name: 100,
  nameMin: 1,
  /** Live links a person holds in one organization. */
  perPerson: 20,
  /** Projects and boards one link is opened on. */
  scope: 200,
  /** A connector's client: its name, each address it may be sent back to, and how many. */
  clientName: 100,
  redirectUri: 500,
  redirectUris: 5,
  /** A client id, which carries its client whole, and the state a client hands to be given back. */
  clientId: 6000,
  state: 2000,
  /** Minutes a connector's code may be exchanged for its link's token. */
  grantMinutes: 5,
} as const;
