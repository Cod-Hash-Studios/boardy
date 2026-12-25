"use client";

/**
 * Whether someone is signed in on this browser, for a public board's request to change it (SHR-10):
 * the auth client loaded as it is first asked, so a reader who only looks never pays for it.
 */
export async function isSignedIn(): Promise<boolean> {
  const { currentSession } = await import("@/lib/auth/client");
  return Boolean((await currentSession()).data);
}
