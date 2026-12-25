import { z } from "zod";
import { LANDING_KINDS, ONBOARDING_FORMS, SHARE_ACCESS, TARGET_KINDS } from "./enums";

export const targetRefSchema = z
  .object({ kind: z.enum(TARGET_KINDS), id: z.uuid(), name: z.string() })
  .meta({ id: "TargetRefDTO" });

export const shareSchema = z
  .object({
    id: z.uuid(),
    target: targetRefSchema,
    /** The guest, or the address while the invitation waits. */
    person: z.object({
      name: z.string().nullable(),
      email: z.string(),
      initials: z.string(),
    }),
    access: z.enum(SHARE_ACCESS),
    /** The invitation is not accepted yet. */
    pending: z.boolean(),
    /** SHR-04: given to a member whose role gives as much or more, recorded all the same. */
    addsNothing: z.boolean(),
    revision: z.int().positive(),
  })
  .meta({ id: "ShareDTO" });
export type ShareDTO = z.infer<typeof shareSchema>;

/** Who has access: the members by count alone (never a guest among them), the guests by name (SHR-07). */
export const sharesSchema = z
  .object({ members: z.object({ count: z.int().nonnegative() }), guests: z.array(shareSchema) })
  .meta({ id: "SharesDTO" });
export type SharesDTO = z.infer<typeof sharesSchema>;

/** The organization a project or a board is in, for a link that names it alone (decision 0039). */
export const targetPlaceSchema = z
  .object({ organizationId: z.uuid() })
  .meta({ id: "TargetPlaceDTO" });
export type TargetPlaceDTO = z.infer<typeof targetPlaceSchema>;

export const landingSchema = z
  .object({ kind: z.enum(LANDING_KINDS), id: z.uuid().nullable() })
  .meta({ id: "LandingDTO" });
export type LandingDTO = z.infer<typeof landingSchema>;

/** AUTH-09: the address an invitation's or a share's email was sent to, for the sign-in to hold it. */
export const invitationAddressSchema = z
  .object({ email: z.string() })
  .meta({ id: "InvitationAddressDTO" });

/** An invitation of the caller's own that ran out: what the refused link's page says of it. */
export const lapsedInvitationSchema = z
  .object({ organizationName: z.string(), expiresAt: z.iso.datetime() })
  .meta({ id: "LapsedInvitationDTO" });

export type LapsedInvitationDTO = z.infer<typeof lapsedInvitationSchema>;

export const onboardingSchema = z
  .object({
    form: z.enum(ONBOARDING_FORMS),
    email: z.string(),
    /** The provider's, if the account came through one (ONB-04), else empty. */
    name: z.string(),
    /** ONB-03: the share the page names. */
    share: z
      .object({ by: z.string(), target: targetRefSchema, access: z.enum(SHARE_ACCESS) })
      .nullable(),
    /** ONB-06: the invitation the page names. */
    invitation: z.object({ id: z.uuid(), by: z.string(), organization: z.string() }).nullable(),
  })
  .meta({ id: "OnboardingDTO" });
export type OnboardingDTO = z.infer<typeof onboardingSchema>;

/**
 * SHR-11 to SHR-13: what asking to change a board read by its public link came to: the board opens
 * already, invitations wait for the address, or the request went to who may share it.
 */
export const editRequestAnswerSchema = z
  .discriminatedUnion("status", [
    z.object({ status: z.literal("open"), boardId: z.uuid() }),
    z.object({
      status: z.literal("invited"),
      invitations: z.array(z.object({ id: z.string(), organization: z.string() })),
    }),
    z.object({ status: z.literal("requested"), already: z.boolean() }),
  ])
  .meta({ id: "EditRequestAnswerDTO" });
export type EditRequestAnswerDTO = z.infer<typeof editRequestAnswerSchema>;
