/**
 * Every length and promised duration, read by the API, the forms and the copy alike, so a
 * form never accepts what the API refuses and a sentence never promises what the config does not do.
 * Lengths are in characters. A module's own lengths live in `modules/<m>/limits.ts`.
 */
export const LIMITS = {
  // A person and an organization, as Better Auth stores them
  personName: 100,
  personNameMin: 2,
  organizationName: 100,
  /**
   * An organization's logo, as sent: a small picture kept with its row, in bytes and in pixels a
   * side. Its base64 fits the API's default body (64 kB), so its route asks for no ceiling of its own.
   */
  organizationLogoBytes: 40_000,
  organizationLogoSide: 512,
  organizationNameMin: 2,
  organizationSlug: 60,
  imageUrl: 2048,
  cursor: 512,

  // Signing in and staying signed in
  signInCodeDigits: 6,
  signInCodeMinutes: 5,
  /** A new code starts a new count. */
  signInCodeAttempts: 3,
  /** The desktop app's one-time code, on its way from the browser to the app. */
  desktopCodeMinutes: 2,
  /** Renewed at most once a day while used. */
  sessionDays: 7,
  /** From sign-in, however often the session is renewed. */
  sessionMaxDays: 30,
  /** The longest the store review account may stay open from the API's start, since a review takes days. */
  reviewAccountDays: 60,
  impersonationMinutes: 60,
  idTokenBytes: 8192,
  /** Checked before the version's pattern is read. */
  appVersionLength: 32,
  nonceLength: 128,
  /** Set high because many phones share a carrier's address. */
  anonymousAccountsPerAddressDay: 50,

  // What an email links to
  /**
   * A month, as Slack's: a teammate invited during a busy week still finds the link working; the
   * link opens only for the address it was sent to, and a resend counts a month again.
   */
  invitationHours: 30 * 24,
  /** How long a settled invitation keeps its address past expiry. The audit log keeps what happened. */
  invitationRetentionDays: 30,
  accountDeletionHours: 24,

  // Consent
  /** Six months, the CNIL's recommendation. */
  consentRenewalDays: 182,

  // Product statistics
  /** Reduced to its host before it is kept. */
  statsReferrer: 2048,
  /** A DNS name's maximum; a longer host is dropped. */
  statsReferrerHost: 253,
  statsUtmValue: 64,
  /** The CNIL's 25 months. */
  statsKeptMonths: 25,
  /** 90 days, the widest window the monitor' contract answers. the monitor itself asks 24 hours at most. */
  statsMonitorWindowHours: 2160,

  // Writes
  /** A client replaying an offline write must send it within this bound. */
  idempotencyRetentionHours: 24,

  // What a job carries
  jobExternalRef: 255,

  // The AI module
  /** Acceptance rates are measured over this window. */
  aiProposalKeptDays: 90,
  /** A longer AI text shows as plain text. */
  aiMarkdownChars: 20_000,

  // Notifications
  notificationTextParam: 200,
  /** More recipients is a broadcast. */
  notifyRecipients: 100,
  notificationRetentionDays: 90,
  /** Past it the badge shows "99+". */
  unreadCountCap: 100,
  deliveryAttempts: 5,
  notificationReadIds: 100,
  /** `0` is midnight. */
  quietHoursLastMinute: 1439,
  timeZoneName: 64,
  pushAddressChars: 255,
  appVersionChars: 32,
  /** A new device drops the least recently seen. */
  devicesPerPerson: 10,
  /** The age at which FCM expires an Android registration, which Firebase asks the server to prune. */
  deviceStaleDays: 270,
  /** Keeps a message under FCM's 4 KB. */
  pushBodyChars: 1000,
  broadcastTitle: 100,
  /** A push cuts it shorter. */
  broadcastBody: 1000,
  /** Recipients written per fan-out transaction. */
  fanoutBatch: 500,
  /** Past this many members the audience count says `capped`. */
  broadcastAudienceScan: 10_000,
  /** From this audience size, the admin confirms the count before sending. */
  broadcastConfirmAudience: 1000,
} as const;
