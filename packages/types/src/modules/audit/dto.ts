import { z } from "zod";
import { AUDIT_ACTIONS, AUDIT_JOBS, AUDIT_METADATA, AUDIT_TARGET_TYPES } from "../../audit";
import { openEnum } from "../../open-enum";

/**
 * `label` is denormalised on purpose: the entry outlives the account, and a later rename must not
 * rewrite who acted. It is `null` only after erasure.
 */
export const auditActorSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("person"),
      id: z.uuid().nullable(),
      label: z.string().nullable(),
      /** A platform operator acted as this person. */
      impersonated: z.boolean(),
    }),
    z.object({
      kind: z.literal("operator"),
      id: z.uuid().nullable(),
      label: z.string().nullable(),
    }),
    z.object({ kind: z.literal("job"), job: openEnum(AUDIT_JOBS) }),
    /** A person's agent link acting as them: `id` the person, `label` the link's name then. */
    z.object({
      kind: z.literal("agent"),
      id: z.uuid().nullable(),
      label: z.string().nullable(),
      linkId: z.uuid().nullable(),
    }),
  ])
  .meta({ id: "AuditActorDTO" });
export type AuditActorDTO = z.infer<typeof auditActorSchema>;

const fieldsOf = (schema: z.ZodType) =>
  schema instanceof z.ZodObject ? Object.keys(schema.shape).length : 0;

export const auditEntrySchema = z
  .object({
    id: z.uuid(),
    organizationId: z.uuid(),
    action: openEnum(AUDIT_ACTIONS),
    /** `null` when nobody performed it, such as a vendor callback. */
    actor: auditActorSchema.nullable(),
    targetType: z.enum(AUDIT_TARGET_TYPES),
    /** `null` for an organization-wide change. */
    targetId: z.string().nullable(),
    /**
     * Each shape once: two actions sharing a schema add nothing to what a client reads. The one that
     * names the most fields first, since an entry is read by the first that takes it, and `{ name }`
     * takes every one that has a name.
     */
    metadata: z.union(
      [...new Set(Object.values(AUDIT_METADATA))].sort(
        (one, other) => fieldsOf(other) - fieldsOf(one),
      ),
    ),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "AuditEntryDTO" });
export type AuditEntryDTO = z.infer<typeof auditEntrySchema>;
