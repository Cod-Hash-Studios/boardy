import { Hono } from "hono";
import { env } from "../../config/env";
import { moduleRoutes } from "../routing";
import { auth } from "./instance";
import { withReplacedInvitations } from "./replaced-invitations";
import { signInOptions } from "./sign-in-options";

/**
 * Better Auth, mounted as-is. `./middleware.ts` does not run here, so the `before` hook
 * (`./request-guard.ts`) repeats its ban and impersonation checks.
 */
const authRoutes = new Hono();

authRoutes.on(["POST", "GET"], "/*", (c) => withReplacedInvitations(() => auth.handler(c.req.raw)));

/** Public, so it must hold no secret. The web reads it to render only the enabled sign-in methods. */
const { router: configRoutes, mount } = moduleRoutes("config");

mount("GET /api/v1/config", {
  summary: "Public runtime configuration",
  description:
    "What the API has enabled, such as the sign-in methods, the fixed sign-in code of a local stack, the web's push keys and the origin its stored images are read from. No session needed.",
  handler: () => ({
    auth: {
      google: env.googleEnabled,
      googleIdToken: env.googleIdTokenEnabled,
      apple: env.appleEnabled,
      appleWeb: env.appleWeb !== null,
      github: env.githubEnabled,
      anonymous: signInOptions().anonymous,
      // `config/env.ts` refuses it beyond a loopback stack.
      testCode: env.AUTH_TEST_OTP ?? null,
    },
    mobile: env.mobileMinimums,
    push: { web: env.webPush },
    // Bun presigns path-style, so a signed URL's origin is the endpoint's.
    storage: { readOrigin: env.storage ? new URL(env.storage.endpoint).origin : null },
    screens: { origin: new URL(env.SCREENS_ORIGIN).origin },
    hostedAgent: env.runner !== null,
  }),
});

export { authRoutes, configRoutes };
