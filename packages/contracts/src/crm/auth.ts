import { z } from "zod";
import { crmLocaleSchema, ERROR_CODES, idSchema, optionalPhone, platformRefSchema, refSchema, text } from "./common";
import { currentWorkspaceSchema, workspaceRefSchema } from "./workspaces";

export const USER_ROLES = ["ADMIN", "MANAGER", "EMPLOYEE"] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

/**
 * Parts of the CRM that access is granted to. TASKS covers tasks and appointments. EMAILS: the shared inboxes given to
 * the person or their departments (VIEW reads them, EDIT also sends and replies). RECRUITMENT: job applications from
 * the website (VIEW reads them and their CVs, EDIT also moves, assigns and notes them, MANAGE deletes). HR: Kouland's
 * employees, time off and payroll records (VIEW reads, EDIT manages, MANAGE also deletes). PHONE: calls and SMS on
 * the company number (VIEW sees them, EDIT also calls, texts and rings for incoming calls). PAYMENTS: customers'
 * payments and payments to employees (VIEW sees them, EDIT asks for and records payments, MANAGE also deletes);
 * payments to employees also need Payroll access. PAYROLL: salaries, bank and tax details, pay runs and payslips
 * (VIEW sees them, EDIT changes pay and prepares pay runs, MANAGE also approves and finalizes pay runs). ATTENDANCE:
 * the time clock (VIEW sees everyone's punches and photos, EDIT also decides and records corrections and sets work
 * locations, MANAGE also deletes locations); managers and department heads see and decide for their team without it.
 * GITHUB: the organizations connected through the GitHub App (VIEW sees repositories, EDIT also sends tickets and
 * invites collaborators, MANAGE also creates repositories, links them to platforms and removes people).
 */
export const PERMISSION_AREAS = ["CUSTOMERS", "SALES", "TICKETS", "TASKS", "EMAILS", "RECRUITMENT", "HR", "ATTENDANCE", "PAYROLL", "PHONE", "PAYMENTS", "GITHUB"] as const;
export const permissionAreaSchema = z.enum(PERMISSION_AREAS);
export type PermissionArea = z.infer<typeof permissionAreaSchema>;

/** VIEW: read. EDIT: also create and update. MANAGE: also delete. Ordered from least to most. */
export const ACCESS_LEVELS = ["VIEW", "EDIT", "MANAGE"] as const;
export const accessLevelSchema = z.enum(ACCESS_LEVELS);
export type AccessLevel = z.infer<typeof accessLevelSchema>;

/** The highest level each role can be given. Administrators always have every level. */
export const MAX_LEVEL_BY_ROLE: Record<UserRole, AccessLevel> = { ADMIN: "MANAGE", MANAGER: "MANAGE", EMPLOYEE: "EDIT" };

/** True when `granted` is at least `required`. */
export function levelAllows(granted: AccessLevel | null | undefined, required: AccessLevel): boolean {
  return granted != null && ACCESS_LEVELS.indexOf(granted) >= ACCESS_LEVELS.indexOf(required);
}

/** Access per area; null means no access. */
export const accessMapSchema = z.object({
  CUSTOMERS: accessLevelSchema.nullable().default(null),
  SALES: accessLevelSchema.nullable().default(null),
  TICKETS: accessLevelSchema.nullable().default(null),
  TASKS: accessLevelSchema.nullable().default(null),
  EMAILS: accessLevelSchema.nullable().default(null),
  RECRUITMENT: accessLevelSchema.nullable().default(null),
  HR: accessLevelSchema.nullable().default(null),
  ATTENDANCE: accessLevelSchema.nullable().default(null),
  PAYROLL: accessLevelSchema.nullable().default(null),
  PHONE: accessLevelSchema.nullable().default(null),
  PAYMENTS: accessLevelSchema.nullable().default(null),
  GITHUB: accessLevelSchema.nullable().default(null),
});
export type AccessMap = z.output<typeof accessMapSchema>;

/** An access map with no area granted. */
export const noAccess = (): AccessMap => ({ CUSTOMERS: null, SALES: null, TICKETS: null, TASKS: null, EMAILS: null, RECRUITMENT: null, HR: null, ATTENDANCE: null, PAYROLL: null, PHONE: null, PAYMENTS: null, GITHUB: null });

export const PASSWORD_MIN = 10;
export const passwordSchema = z
  .string({ required_error: ERROR_CODES.required })
  .min(PASSWORD_MIN, ERROR_CODES.passwordTooShort)
  .max(200, ERROR_CODES.tooLong);

/** POST /auth/login */
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, ERROR_CODES.required).max(254, ERROR_CODES.tooLong),
  password: z.string().min(1, ERROR_CODES.required).max(200, ERROR_CODES.tooLong),
});
export type LoginInput = z.input<typeof loginSchema>;

/** The signed-in user, as GET /auth/me returns it. */
export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: userRoleSchema,
  locale: crmLocaleSchema,
  /** Phone that customer calls ring, and that click-to-call rings first. */
  phone: z.string().nullable(),
  access: accessMapSchema,
  /** True for administrators and for accounts given every platform. */
  allPlatforms: z.boolean(),
  /** The active platforms this account may work in, in display order. */
  platforms: z.array(platformRefSchema),
  /** The person's employee record (My HR) in this workspace, when HR linked one to this account. */
  employeeId: z.string().nullable().default(null),
  /** Account owners create workspaces and administer every one of them. */
  isOwner: z.boolean().default(false),
  /** The workspace this browser tab works in; `role`, `access` and `platforms` are the account's there. */
  workspace: currentWorkspaceSchema,
  /** Every workspace the account can open. */
  workspaces: z.array(workspaceRefSchema).default([]),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/** POST /auth/password */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, ERROR_CODES.required).max(200),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;
export type ChangePassword = z.output<typeof changePasswordSchema>;

/** PATCH /auth/me */
export const updateProfileSchema = z.object({ name: text(120).optional(), locale: crmLocaleSchema.optional(), phone: optionalPhone.optional() });
export type UpdateProfileInput = z.input<typeof updateProfileSchema>;

// ---- Accounts (administrators only) ----

const accountFields = {
  name: text(120),
  role: userRoleSchema,
  allPlatforms: z.boolean().default(false),
  platformIds: z.array(idSchema).max(200).default([]),
  /** Departments the person belongs to (gives them the departments' shared inboxes). */
  departmentIds: z.array(idSchema).max(100).default([]),
  access: accessMapSchema,
  locale: crmLocaleSchema.default("en"),
};

/** Employees cannot be given MANAGE (delete) on any area. */
function checkRoleLimits(value: { role?: UserRole; access?: AccessMap }, ctx: z.RefinementCtx) {
  if (!value.role || !value.access) return;
  const max = MAX_LEVEL_BY_ROLE[value.role];
  for (const area of PERMISSION_AREAS) {
    const level = value.access[area];
    if (level && !levelAllows(max, level)) ctx.addIssue({ code: "custom", path: ["access", area], message: ERROR_CODES.invalid });
  }
}

/**
 * POST /users. There is no password: the person receives an invitation email and chooses their own password.
 */
export const createUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().min(1, ERROR_CODES.required).max(254, ERROR_CODES.tooLong).email(ERROR_CODES.email),
    ...accountFields,
  })
  .superRefine(checkRoleLimits);
export type CreateUserInput = z.input<typeof createUserSchema>;

/** PATCH /users/:id */
export const updateUserSchema = z
  .object({
    name: accountFields.name.optional(),
    role: userRoleSchema.optional(),
    isActive: z.boolean().optional(),
    allPlatforms: z.boolean().optional(),
    platformIds: z.array(idSchema).max(200).optional(),
    departmentIds: z.array(idSchema).max(100).optional(),
    access: accessMapSchema.optional(),
    locale: crmLocaleSchema.optional(),
    phone: optionalPhone.optional(),
    /** FreePBX extension (digits); empty removes it. */
    sipExtension: z
      .string()
      .trim()
      .regex(/^\d{0,10}$/, ERROR_CODES.invalid)
      .transform((value) => value || null)
      .optional(),
    /** The extension's SIP password (write-only); left out: unchanged. */
    sipPassword: z.string().min(1, ERROR_CODES.required).max(200, ERROR_CODES.tooLong).optional(),
  })
  .superRefine(checkRoleLimits);
export type UpdateUserInput = z.input<typeof updateUserSchema>;

export const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: userRoleSchema,
  isActive: z.boolean(),
  allPlatforms: z.boolean(),
  platformIds: z.array(z.string()),
  departmentIds: z.array(z.string()),
  access: accessMapSchema,
  locale: crmLocaleSchema,
  phone: z.string().nullable(),
  /** FreePBX extension, and whether its password is saved. */
  sipExtension: z.string().nullable().default(null),
  hasSipPassword: z.boolean().default(false),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  /** True until the person accepts their invitation and chooses a password. */
  invitationPending: z.boolean(),
});
export type User = z.infer<typeof userSchema>;

// ---- Invitation and password links ----

export const TOKEN_PURPOSES = ["INVITE", "RESET_PASSWORD"] as const;
export const tokenPurposeSchema = z.enum(TOKEN_PURPOSES);
export type TokenPurpose = z.infer<typeof tokenPurposeSchema>;

/**
 * What the administrator gets back after an invitation or a password link is made. `link` is only given when the
 * email could not be sent (no email provider configured, or the provider failed), so the administrator can pass
 * it on another way.
 */
export const linkReceiptSchema = z.object({ emailSent: z.boolean(), link: z.string().nullable() });
export type LinkReceipt = z.infer<typeof linkReceiptSchema>;

/** POST /users answers the new account and its invitation. */
export const invitedUserSchema = z.object({ user: userSchema, invitation: linkReceiptSchema });
export type InvitedUser = z.infer<typeof invitedUserSchema>;


/** GET /auth/links/:token: whose link it is, before they choose a password. */
export const linkInfoSchema = z.object({
  purpose: tokenPurposeSchema,
  email: z.string(),
  name: z.string(),
  locale: crmLocaleSchema,
});
export type LinkInfo = z.infer<typeof linkInfoSchema>;

/** POST /auth/links/:token: choose the password; signs the person in. */
export const useLinkSchema = z.object({ password: passwordSchema });
export type UseLinkInput = z.input<typeof useLinkSchema>;

/** People a record can be assigned to (GET /users/assignable). */
export const assignableUsersSchema = z.array(refSchema);
