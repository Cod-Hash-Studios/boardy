import { moduleRoutes } from "../routing";
import { countEvent, countView, statsNumbers } from "./service";

/** Anyone posts, each address bounded. The answer is 204 whether the view was counted or not. */
const { router, mount } = moduleRoutes("stats");

mount("POST /api/v1/stats/views", {
  summary: "Count a view of a page or a screen",
  description:
    "The route's pattern, never its path: one of its platform's patterns, the entry the same, else 400 VALIDATION_ERROR. A referrer is kept as its host, a campaign's value as a short lowercase token or not at all. Counted only with the consent the deployment's audience asks for, never for a robot; answered 204 either way. Each client address may post 120 a minute: past that, 429 RATE_LIMITED with Retry-After.",
  errors: ["VALIDATION_ERROR", "RATE_LIMITED"],
  handler: ({ clientAddress, userAgent, consent, input: { json } }) =>
    countView({ clientAddress, userAgent, consent }, json),
});

mount("POST /api/v1/stats/events", {
  summary: "Count a step of the funnel",
  description:
    "A name of the analytics' registry, with no property, sent from a page or a screen as a view is, and counted as one is; answered 204 either way. It shares the views' 120 a minute per client address.",
  errors: ["VALIDATION_ERROR", "RATE_LIMITED"],
  handler: ({ clientAddress, userAgent, consent, input: { json } }) =>
    countEvent({ clientAddress, userAgent, consent }, json),
});

mount("GET /api/v1/admin/stats", {
  summary: "Read the product's numbers over a window, for a platform admin",
  description:
    "Two days of the reporting zone, `from` and `to`, both counted, spanning 25 months at most and ending no later than its today, or neither for the 30 days ending today there: the visitors' funnel (estimates), the persons' stages, the organizations, the actives and the weekly cohorts, each beside the previous period of as many days. A figure read from the daily counts or the days of use is null for a period before the months kept. Anyone but a platform admin acting as themselves is answered 404 NOT_FOUND, as a path nothing serves.",
  errors: ["VALIDATION_ERROR"],
  handler: ({ input: { query } }) => statsNumbers(query),
});

export { router as statsRoutes };
