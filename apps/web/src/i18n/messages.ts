import type common from "../../messages/en/common.json";
import type dashboard from "../../messages/en/dashboard.json";
import type kit from "../../messages/en/kit.json";
import type legal from "../../messages/en/legal.json";
import type marketing from "../../messages/en/marketing.json";
import type meta from "../../messages/en/meta.json";
import type access from "../modules/access/messages/en.json";
import type account from "../modules/account/messages/en.json";
import type agents from "../modules/agents/messages/en.json";
import type ai from "../modules/ai/messages/en.json";
import type archives from "../modules/archives/messages/en.json";
import type audit from "../modules/audit/messages/en.json";
import type auth from "../modules/auth/messages/en.json";
import type boards from "../modules/boards/messages/en.json";
import type broadcasts from "../modules/broadcasts/messages/en.json";
import type comments from "../modules/comments/messages/en.json";
import type design from "../modules/design/messages/en.json";
import type hosted from "../modules/hosted/messages/en.json";
import type library from "../modules/library/messages/en.json";
import type notifications from "../modules/notifications/messages/en.json";
import type organizations from "../modules/organizations/messages/en.json";
import type projects from "../modules/projects/messages/en.json";
import type proposals from "../modules/proposals/messages/en.json";
import type screens from "../modules/screens/messages/en.json";
import type start from "../modules/start/messages/en.json";
import type stats from "../modules/stats/messages/en.json";
import type storage from "../modules/storage/messages/en.json";
import type users from "../modules/users/messages/en.json";
import type versions from "../modules/versions/messages/en.json";
import type { Domain } from "./domains";

/**
 * Read from the default locale's files, so a missing key is a compile error.
 * The parity test holds every other locale to these keys.
 */
type PlatformMessages = {
  meta: typeof meta;
  common: typeof common;
  dashboard: typeof dashboard;
  marketing: typeof marketing;
  legal: typeof legal;
  kit: typeof kit;
};

export type AppMessages = PlatformMessages & {
  access: typeof access;
  agents: typeof agents;
  account: typeof account;
  ai: typeof ai;
  archives: typeof archives;
  audit: typeof audit;
  auth: typeof auth;
  boards: typeof boards;
  broadcasts: typeof broadcasts;
  comments: typeof comments;
  design: typeof design;
  hosted: typeof hosted;
  library: typeof library;
  notifications: typeof notifications;
  organizations: typeof organizations;
  projects: typeof projects;
  proposals: typeof proposals;
  screens: typeof screens;
  start: typeof start;
  stats: typeof stats;
  storage: typeof storage;
  users: typeof users;
  versions: typeof versions;
};

// Fails to compile unless `AppMessages` has exactly one field per domain of `DOMAINS`.
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const everyDomain: Exactly<keyof AppMessages, Domain> = true;
void everyDomain;

declare module "next-intl" {
  interface AppConfig {
    Messages: AppMessages;
  }
}
