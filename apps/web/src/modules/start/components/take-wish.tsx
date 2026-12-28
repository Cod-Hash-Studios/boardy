"use client";

import { useBeginAgain } from "@app/data/modules/start/hooks";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname, useRouter } from "@/i18n/navigation";
import { dropWish, readWish } from "../lib/wish";
import { Scene } from "./scene";

/**
 * STA-25: who has an organization already and wrote in the landing's field gets a project and a
 * board of it, then the start opens. With nothing written, the start that goes on, else the home.
 */
export function TakeWish({
  children,
  load = (path) => window.location.replace(path),
}: {
  /** The start that goes on already: words sent since take its place. */
  children?: ReactNode;
  /** Loads the start as a whole document, drawn again by the server: a test records it instead. */
  load?: (path: string) => void;
}) {
  const locale = useAppLocale();
  const router = useRouter();
  const say = useOutcome("start.errors");
  const begin = useBeginAgain();
  const taken = useRef(false);
  const [isTaking, setTaking] = useState(false);

  useEffect(() => {
    if (taken.current) return;
    taken.current = true;
    const wish = readWish();
    const goOn = () => (children ? setTaking(false) : router.replace("/dashboard"));
    if (!wish?.sent) return goOn();
    setTaking(true);
    void say(begin.mutateAsync({ words: wish.words })).then((begun) => {
      if (!begun) return goOn();
      dropWish();
      load(getPathname({ href: "/start", locale }));
    });
  });

  return children && !isTaking ? children : <Scene>{null}</Scene>;
}
