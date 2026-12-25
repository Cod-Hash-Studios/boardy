"use client";

import { useState } from "react";
import { loadable } from "@/lib/loadable";
import { useWelcome } from "@/stores/welcome";

const Welcome = loadable(() => import("./welcome").then((m) => m.Welcome));

/**
 * The welcome's door (ONB-09), in the app's shell: nothing of the welcome, its player, its paper,
 * is loaded on any page until it is owed. Once opened it stays mounted, so the word and the paper
 * that close it are not cut short as it stops being owed.
 */
export function WelcomeGate() {
  const owed = useWelcome((state) => state.ready && state.due);
  const [opened, setOpened] = useState(false);
  if (owed && !opened) setOpened(true);
  return opened ? <Welcome /> : null;
}
