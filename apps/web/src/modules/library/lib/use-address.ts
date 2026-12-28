"use client";

import {
  type LibraryAddress,
  readLibraryParams,
  writeLibraryParams,
} from "@app/data/modules/library/params";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";

const keyOf = ({ sought, open }: LibraryAddress) => JSON.stringify([sought, open]);

/**
 * What the page shows, kept in its address: changed here, it shows at once and the address follows;
 * changed by Back, Forward or a link, the page follows it. `followed` draws what came that way.
 */
export function useAddress(followed: (show: () => void) => void) {
  const params = useSearchParams();
  const [shown, setShown] = useState(() => readLibraryParams((name) => params.get(name)));
  /** What this page wrote last, which it is not told again. */
  const written = useRef(keyOf(shown));

  const follow = useEffectEvent((next: LibraryAddress) => {
    if (keyOf(next) === written.current) return;
    written.current = keyOf(next);
    followed(() => setShown(next));
  });
  useEffect(() => follow(readLibraryParams((name) => params.get(name))), [params]);

  function show(next: LibraryAddress, how: "push" | "replace" = "replace") {
    written.current = keyOf(next);
    setShown(next);
    const address = new URL(window.location.href);
    writeLibraryParams(next, address.searchParams);
    if (how === "push") window.history.pushState(null, "", address);
    else window.history.replaceState(null, "", address);
  }
  return [shown, show] as const;
}
