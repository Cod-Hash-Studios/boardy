---
status: building
prefix: AUTH
cells:
  "AUTH · Sign in · Main":
    scenarios: [AUTH-01, AUTH-02, AUTH-03, AUTH-04, AUTH-09, AUTH-12, AUTH-13, AUTH-15]
    entry: ["an address typed, or a link of an email Boardy sends (an invitation, a share) when no one is signed in"]
    not_drawn:
      - "Loading: Recevoir le code shows its spinner, the field kept — AUTH-01"
      - "Error: under the field, the address is refused and nothing is sent — AUTH-02"
      - "Continuer avec Google, Continuer avec GitHub: the provider's own page, then back — AUTH-03"
      - "EN: the same page in English — AUTH-04"
      - "Arriving from an email's link: the field holds the address the email was sent to — AUTH-09"
      - "Refused, too many codes asked: the sentence under the field, nothing sent — AUTH-12"
      - "Back from Google or GitHub without signing in: the same page and its sentence — AUTH-13"
      - "A provider the deployment does not set: its button is not shown — AUTH-03"
  "AUTH · Code · Main":
    scenarios: [AUTH-05, AUTH-06, AUTH-07, AUTH-08, AUTH-09, AUTH-10, AUTH-11, AUTH-12, AUTH-14]
    not_drawn:
      - "An account already made: Entrer leads to the home of its organization — AUTH-05"
      - "Loading: Entrer shows its spinner — AUTH-05"
      - "Error, a wrong code: the tries left under the field — AUTH-06"
      - "Error, a code expired or no try left: a new code asked for, the field emptied — AUTH-07"
      - "Renvoyer le code: a toast, the old code stops working — AUTH-08"
      - "Arriving from an email's link: Entrer leads where the link pointed — AUTH-09"
      - "A guest with no organization of its own: Entrer leads to the last project or board shared with it — AUTH-10"
      - "A member of several organizations: Entrer leads to the home of the one it used last — AUTH-11"
      - "Refused, too many codes asked: the sentence, nothing sent — AUTH-12"
      - "Nothing to land on, no organization and no share left: a page that says so and offers to create an organization — AUTH-14"
---

# Sign in

## Intent

A person reaches their boards without a password: an email address, then a
code it brings, or their Google or GitHub account. The account is made on
first use, so signing in and signing up are one page; what follows a first
sign-in is the onboarding's.

## Who may

Anyone signed out. A guest, invited by a share, signs in the same way
(Sign-in).

## Rules and scenarios

### An address, then a code

The code has 6 digits and works 5 minutes, for 3 tries
(`LIMITS.signInCodeDigits`, `LIMITS.signInCodeMinutes`,
`LIMITS.signInCodeAttempts`).

- **AUTH-01** Given a person signed out on the sign-in page, when they type
  their address and choose "Recevoir le code", then the code page opens,
  naming the address, and an email brings them a 6-digit code.
- **AUTH-02** Given the sign-in page, when the address typed is not an
  address, then the field says so and no email is sent.
- **AUTH-05** Given the code page, when they type the right code within 5
  minutes and choose "Entrer", then they are signed in: a new account goes
  to the onboarding first, then where AUTH-09 to AUTH-11 lead; an account
  already made goes there at once.
- **AUTH-06** Given the code page, when they type a wrong code, then the
  page says it does not work and how many tries are left.
- **AUTH-07** Given a code expired, or tried 3 times, when they type it,
  then the page says it no longer works and asks for a new one; that code
  never works again.
- **AUTH-08** Given the code page, when they choose "Renvoyer le code",
  then a new code is sent to the same address and the one before stops
  working.

### Where a sign-in leads

- **AUTH-09** Given a person signed out who follows the link of an email
  Boardy sent them (a share, an invitation), when the sign-in page opens,
  then its field already holds the address the email was sent to, and once
  the code is entered they land where the link pointed: the project or the
  board shared, or the invitation's answer. The link carries a token the
  server resolves, never the address itself, so no address enters a URL
  and a link forwarded to someone else prefills nothing they did not
  already have.
- **AUTH-10** Given a guest, who belongs to no organization, when they
  sign in with no link to follow, then they land on the last project or
  board still shared with them.
- **AUTH-11** Given a member of several organizations, when they sign in
  with no link to follow, then they land on the home of the organization
  they used last, or, if they no longer belong to it, of the first one
  they belong to.
- **AUTH-14** Given an account with nothing to land on, no organization
  and no share left, when it signs in, then it lands on a page that says
  nothing is open to it any more and offers to create an organization.

- **AUTH-15** Given a person already signed in, when they open the sign-in
  page, from the landing page's button or a link they kept, then they are
  in the app at once, on the page the link named if it named one.

### Google or GitHub

- **AUTH-03** Given the sign-in page, when they choose "Continuer avec
  Google" or "Continuer avec GitHub" and accept on the provider's page,
  then they come back signed in, the account made on first use with the
  address and the name the provider gives, and land as AUTH-05, AUTH-09 to
  AUTH-11 and AUTH-14 say. A provider the deployment does not set (`GOOGLE_CLIENT_ID`
  and `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`) has no button.
- **AUTH-13** Given the provider's page, when they cancel or refuse there,
  then they are back on the sign-in page, signed out, and it says the
  sign-in did not go through and that a code works too.

### The language

- **AUTH-04** Given the sign-in page in French, when they choose "EN" in the language switch,
  then the page is in English, and so are the emails that follow.

## Refusals

- **AUTH-12** Given one address, or one network address, that asked for
  codes past the template's throttles' bound (`rate-limit`), when it asks
  again, either on the sign-in page or with "Renvoyer le code", then
  nothing is sent and the page says to try again in a few minutes.
- Guessing a code: 3 tries per code, then a new one is needed (AUTH-07).

## Out of scope

- Passwords, and an account made by a form.
- Going on without an account, everything kept on the machine: the local
  version, `v2`.
- Being recognised from inside Claude: the artifact version, `v2`.
- The onboarding after a first sign-in: its own spec, with its surface.

## Open questions

None. (Settled 06/12/2026: the French says "tu" everywhere, Languages.)
