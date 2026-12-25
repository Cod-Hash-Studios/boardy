/// <reference types="bun-types" />
// A `next dev --port ${WEB_PORT}` script would miss the root `.env`: the
// shell expands `${WEB_PORT}` before Bun loads the file.

/**
 * With `AUTH_TEST_OTP` set, Next listens on the loopback alone, as the API does
 * (`listenHostname`): the dev sign-in page shows the fixed code. `localhost`, never
 * `127.0.0.1`: Next's middleware renames a loopback host `localhost`, and a rewrite whose
 * origin differs from the listening one is proxied, so a localized pathname redirected to itself.
 */
export function nextDevArgs(env: Record<string, string | undefined>): string[] {
  return [
    "next",
    "dev",
    "--turbopack",
    "--port",
    env.WEB_PORT ?? "3000",
    ...(env.AUTH_TEST_OTP ? ["--hostname", "localhost"] : []),
  ];
}

if (import.meta.main) {
  const proc = Bun.spawn(["bunx", ...nextDevArgs(process.env)], {
    stdio: ["inherit", "inherit", "inherit"],
    env: process.env,
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => proc.kill(signal));
  }

  process.exit(await proc.exited);
}
