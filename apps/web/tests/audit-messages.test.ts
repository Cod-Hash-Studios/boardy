import { describe, expect, it } from "bun:test";
import { AUDIT_ACTIONS, AUDIT_LISTS, AUDIT_OWNER, type AuditAction, LOCALES } from "@app/types";
import { auditHomeOf } from "@/modules/audit/audit-home";
import { messageOf } from "./helpers/render";

/**
 * `tests/i18n.test.ts` passes when an action is missing from every locale, so this checks each one.
 * Each message is formatted with every value, so a broken ICU `select` fails here.
 */
const EVERY_VALUE = {
  name: "Acme",
  email: "person@example.test",
  role: "editor",
  from: "editor",
  to: "admin",
  fields: "the name",
  title: "Q3 report",
  task: "probe.extract",
  promptVersion: 2,
  actionId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  access: "comment",
  label: "Paiement 07",
  screen: "Paiement 05",
  board: "Maquettes app",
  kept: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  agent: "Claude Code · MacBook",
  kind: "screen",
  applied: 3,
  path: "accueil.html",
  created: "true",
  starts: "true",
  usedBy: 4,
  screens: 12,
  prototype: "Parcours client",
};

describe("audit messages", () => {
  for (const locale of LOCALES) {
    it(`has a sentence for every audit action in ${locale}`, () => {
      const t = messageOf(locale);
      const missing = AUDIT_ACTIONS.filter((action) => {
        try {
          return t(`${auditHomeOf(action)}.action.${action}`, EVERY_VALUE).length === 0;
        } catch {
          return true;
        }
      });
      expect(missing).toEqual([]);
    });

    it(`labels every value a list in the log may hold in ${locale}`, () => {
      // The log labels a list value by value (`AUDIT_LISTS`).
      const t = messageOf(locale);
      const missing: string[] = [];
      for (const [action, lists] of Object.entries(AUDIT_LISTS)) {
        const [subject] = action.split(".");
        for (const values of Object.values(lists) as readonly (readonly string[])[]) {
          for (const value of values) {
            const key = `${auditHomeOf(action as AuditAction)}.field.${subject}.${value}`;
            try {
              if (t(key).length === 0) missing.push(key);
            } catch {
              missing.push(key);
            }
          }
        }
      }
      expect(missing).toEqual([]);
    });
  }

  it("are looked up in the namespace of the part that declares the action", () => {
    expect(auditHomeOf("member.joined")).toBe("organizations.audit");
    expect(auditHomeOf("ai_proposal.accepted")).toBe("ai.audit");
    for (const action of AUDIT_ACTIONS)
      expect(auditHomeOf(action)).toBe(`${AUDIT_OWNER[action]}.audit`);
    // An action from a newer API falls back to the log's own namespace.
    expect(auditHomeOf("planted.done" as AuditAction) as string).toBe("audit");
  });
});
