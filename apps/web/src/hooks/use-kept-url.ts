import { useState } from "react";

/** The address a frame opened, kept while it shows the `same`: signed again, it alone changes. */
export function useKeptUrl(url: string, same: string | null): string {
  const [kept, setKept] = useState({ url, same });
  if (kept.same === same) return kept.url;
  setKept({ url, same });
  return url;
}
