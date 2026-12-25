"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { StartupScreen } from "@/components/startup-screen";

/**
 * A signed-in person who opens the sign-in page with a path to come back to goes there at once.
 * The path already carries its locale, so the plain router takes it, as after a sign-in.
 */
export function AlreadySignedIn({ next, label }: { next: string; label: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(next);
  }, [next, router]);
  return <StartupScreen label={label} />;
}
