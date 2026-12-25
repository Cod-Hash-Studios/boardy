/** Fixed-window rate limits stored in Postgres, shared by every replica. */
export {
  type BucketRule,
  consumeThrottle,
  spendBuckets,
  spendThrottle,
  type ThrottleRule,
} from "./service";
