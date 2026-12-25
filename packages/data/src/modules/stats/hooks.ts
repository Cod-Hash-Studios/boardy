"use client";

import { useRead } from "../../hooks/read";
import { adminStatsQuery } from "./queries";

export function useAdminStats(window: { from: string; to: string } | null) {
  return useRead(adminStatsQuery(window));
}
