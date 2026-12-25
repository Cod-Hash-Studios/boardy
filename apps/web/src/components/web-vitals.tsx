"use client";

import type { AnalyticsProperties } from "@app/types";
import { useReportWebVitals } from "next/web-vitals";
import { trackVital } from "@/lib/analytics/door";

/**
 * The share of page loads whose Web Vitals are sent. All of them, because a p75 by route needs
 * a few hundred loads and a fork starts with little traffic. Lower it past about 100 000 loads a month.
 */
export const WEB_VITALS_SHARE = 1;

type Vital = AnalyticsProperties<"web_vital_measured">;

interface Measure {
  name: string;
  value: number;
  rating: Vital["rating"];
}

/** CLS is a unitless score under 1, sent in thousandths as a whole number. */
const CLS_SCALE = 10 ** 3;

const SENT = new Set<string>(["LCP", "INP", "CLS"]);

/** Sends LCP, INP and CLS of one page load, or none: the sample is drawn once per load. */
export function createVitalReporter({
  share,
  random = Math.random,
  send,
}: {
  share: number;
  random?: () => number;
  send: (vital: Vital) => void;
}): (measure: Measure) => void {
  const measured = random() < share;
  return ({ name, value, rating }) => {
    if (!measured || !SENT.has(name)) return;
    send({
      metric: name as Vital["metric"],
      value: Math.round(name === "CLS" ? value * CLS_SCALE : value),
      rating,
    });
  };
}

const report = createVitalReporter({ share: WEB_VITALS_SHARE, send: trackVital });

export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
