import { z } from "zod";
import { ERROR_CODES, optionalText, text } from "./common";
import { slugify } from "./platforms";

/**
 * Workspaces: each one is a separate business with its own customers, team, settings and records. One account can
 * belong to several, with a different role in each. Account owners create workspaces and administer all of them.
 */

/** The first-time setup of a workspace, in order. Each step can be done or skipped, and resumed later. */
export const ONBOARDING_STEPS = ["details", "platforms", "departments", "team", "phone", "emails"] as const;
export const onboardingStepSchema = z.enum(ONBOARDING_STEPS);
export type OnboardingStep = z.infer<typeof onboardingStepSchema>;

/** A workspace the signed-in account can open, with their role there. */
export const workspaceRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  /** Same values as userRoleSchema (not imported: auth.ts imports this file). */
  role: z.enum(["ADMIN", "MANAGER", "EMPLOYEE"]),
});
export type WorkspaceRef = z.infer<typeof workspaceRefSchema>;

/** The workspace the browser tab works in, as GET /auth/me returns it. */
export const currentWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  timeZone: z.string(),
  currency: z.string(),
  legalName: z.string().nullable(),
  isPrimary: z.boolean(),
  /** Setup steps not yet done or skipped; empty when the setup is finished. */
  onboardingLeft: z.array(onboardingStepSchema),
});
export type CurrentWorkspace = z.infer<typeof currentWorkspaceSchema>;

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(40, ERROR_CODES.tooLong)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, ERROR_CODES.slug);

const timeZoneSchema = z
  .string()
  .trim()
  .min(1, ERROR_CODES.required)
  .max(60, ERROR_CODES.tooLong)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, ERROR_CODES.invalid);

const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, ERROR_CODES.invalid);

const workspaceFields = {
  name: text(120),
  legalName: optionalText(200),
  timeZone: timeZoneSchema.default("America/Chicago"),
  currency: currencySchema.default("USD"),
};

/**
 * POST /workspaces (account owners). The slug is made from the name when left empty. `adminEmail`: who administers
 * it, invited if they have no account yet; empty means the owner sets it up themselves.
 */
export const createWorkspaceSchema = z
  .object({
    ...workspaceFields,
    slug: z.union([z.literal(""), slugSchema]).optional(),
    adminEmail: z
      .string()
      .trim()
      .toLowerCase()
      .max(254, ERROR_CODES.tooLong)
      .optional()
      .transform((value) => value || null)
      .refine((value) => value === null || z.string().email().safeParse(value).success, ERROR_CODES.email),
    adminName: optionalText(120),
  })
  .transform(({ slug, ...rest }) => ({ ...rest, slug: slug || slugify(rest.name) }))
  .refine((value) => value.slug.length > 0, { path: ["slug"], message: ERROR_CODES.slug });
export type CreateWorkspaceInput = z.input<typeof createWorkspaceSchema>;

/** PATCH /workspace (the current workspace's administrators) and PATCH /workspaces/:id (owners). */
export const updateWorkspaceSchema = z.object({
  name: workspaceFields.name.optional(),
  legalName: workspaceFields.legalName.optional(),
  timeZone: timeZoneSchema.optional(),
  currency: currencySchema.optional(),
  slug: slugSchema.optional(),
  /** Owners only. */
  isArchived: z.boolean().optional(),
  /** Owners only: website requests about no particular platform go to this workspace. */
  isPrimary: z.literal(true).optional(),
});
export type UpdateWorkspaceInput = z.input<typeof updateWorkspaceSchema>;

/** POST /workspace/onboarding: a setup step done or skipped. */
export const onboardingStepInputSchema = z.object({ step: onboardingStepSchema });

/** A workspace in the owners' list. */
export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  legalName: z.string().nullable(),
  timeZone: z.string(),
  currency: z.string(),
  isPrimary: z.boolean(),
  isArchived: z.boolean(),
  members: z.number(),
  customers: z.number(),
  platforms: z.number(),
  onboardingLeft: z.array(onboardingStepSchema),
  createdAt: z.string(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

/** POST /workspaces answers the workspace and, when an administrator was invited, whether the email went out. */
export const createdWorkspaceSchema = z.object({
  workspace: workspaceSchema,
  invitation: z.object({ emailSent: z.boolean(), link: z.string().nullable() }).nullable(),
});
export type CreatedWorkspace = z.infer<typeof createdWorkspaceSchema>;
