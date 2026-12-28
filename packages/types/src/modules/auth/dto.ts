import { z } from "zod";

const nativeMinimum = z.object({
  minimumVersion: z.string().nullable(),
  storeUrl: z.string().nullable(),
});

/** Public, so the clients can hide what the API has not enabled, such as a sign-in button. */
export const publicConfigSchema = z
  .object({
    auth: z.object({
      /** The web's redirect flow. */
      google: z.boolean(),
      /** The phone's native sheet (decision 0021). */
      googleIdToken: z.boolean(),
      /** The phone's native sheet. */
      apple: z.boolean(),
      /** Sign in with Apple's redirect flow, on the web. */
      appleWeb: z.boolean(),
      /** GitHub's redirect flow, on the web. */
      github: z.boolean(),
      /** A guest account, linked to an address later. */
      anonymous: z.boolean(),
      /**
       * `AUTH_TEST_OTP`, which the API holds on a loopback stack alone: the web's dev sign-in
       * offers its demo people with it. `null` everywhere else.
       */
      testCode: z.string().nullable(),
    }),
    mobile: z.object({ ios: nativeMinimum, android: nativeMinimum }),
    /**
     * `web` is `null` while `FCM_WEB_*` is unset, and the web then shows no push switch.
     * An older API omits `push`, which a client reads as `null`.
     */
    push: z.object({
      web: z
        .object({
          apiKey: z.string(),
          projectId: z.string(),
          messagingSenderId: z.string(),
          appId: z.string(),
          vapidKey: z.string(),
        })
        .nullable(),
    }),
    /** The origin the web's CSP allows images from. An older API omits `storage`. */
    storage: z.object({ readOrigin: z.string().nullable() }),
    /** The screens' own origin, which the web frames and hears a screen's links from (PRO-02). */
    screens: z.object({ origin: z.string() }),
    /** Whether a person may plug an agent in from the browser. An older API omits it. */
    hostedAgent: z.boolean(),
  })
  .meta({ id: "PublicConfigDTO" });
export type PublicConfigDTO = z.infer<typeof publicConfigSchema>;
