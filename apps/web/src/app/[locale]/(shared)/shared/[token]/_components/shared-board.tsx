"use client";

import type { PublicBoardDTO } from "@app/types/modules/boards/dto";
import type { ReactNode } from "react";
import { loadable } from "@/lib/loadable";
import { PublicBoard } from "@/modules/boards/components/public-board";

/** `auth`'s sign-in, loaded as someone first asks: a reader who only looks never pays for it. */
const SignInPanel = loadable(() => import("./sign-in-panel").then((m) => m.SignInPanel));

/**
 * BRD-41 and SHR-10: the board a public link opens, with `auth`'s sign-in for who asks to change it:
 * the sign-in page itself in a window, its form beside its board (`aside`, the server's), which comes
 * back to the board to ask.
 */
export function SharedBoard({
  aside,
  ...props
}: {
  board: PublicBoardDTO;
  token: string;
  aside: ReactNode;
}) {
  return <PublicBoard {...props} signIn={(next) => <SignInPanel next={next} aside={aside} />} />;
}
