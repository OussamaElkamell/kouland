import { z } from "zod";
import { ERROR_CODES, idSchema, optionalText, platformRefSchema, refSchema } from "./common";

/**
 * GitHub, through Kouland's own GitHub App installed on one or more organizations. The App acts with its own rights;
 * the CRM's GITHUB area decides who may use it: VIEW sees repositories, EDIT (stage 2–3) sends tickets and invites
 * collaborators, MANAGE creates repositories and links them to platforms. Administrators alone connect organizations.
 */

/** GET /github/setup: what is set on the server. */
export const githubSetupSchema = z.object({
  /** The App is known: registered from the CRM, or its GITHUB_APP_* variables are set. */
  configured: z.boolean(),
  /** Where the App comes from: the server's variables, or registered from the CRM. Null when there is none. */
  source: z.enum(["SERVER", "CRM"]).nullable(),
  /** The CRM can register the App itself (INTEGRATIONS_KEY is set, to keep its key encrypted). */
  canRegister: z.boolean(),
  /** The webhook secret is known: GitHub's events are accepted. */
  webhook: z.boolean(),
  /** Where the App's webhook must point (Settings of the App on GitHub). */
  webhookUrl: z.string(),
  /** The App's "Setup URL", where GitHub sends the browser back after an installation. */
  setupUrl: z.string(),
  /** github.com/apps/<slug>, when configured. */
  appUrl: z.string().nullable(),
  /** The App's settings on GitHub (where it is deleted), when registered from the CRM. */
  appSettingsUrl: z.string().nullable(),
});
export type GithubSetup = z.infer<typeof githubSetupSchema>;

/** An organization (or personal account) the App is installed on and that belongs to this workspace. */
export const githubInstallationSchema = z.object({
  id: z.string(),
  installationId: z.number().int(),
  login: z.string(),
  /** "Organization" or "User". Repositories can only be created in organizations. */
  accountType: z.string(),
  avatarUrl: z.string().nullable(),
  /** Suspended on GitHub: nothing can be done until it is unsuspended there. */
  suspended: z.boolean(),
  /** Where the installation's access is changed on GitHub. */
  settingsUrl: z.string(),
  createdAt: z.string(),
});
export type GithubInstallation = z.infer<typeof githubInstallationSchema>;

/** An installation of the App that no workspace has claimed yet (the return from GitHub did not reach the CRM). */
export const githubUnclaimedSchema = z.object({ installationId: z.number().int(), login: z.string(), accountType: z.string() });
export type GithubUnclaimed = z.infer<typeof githubUnclaimedSchema>;

export const GITHUB_ACTIONS = [
  "app.created",
  "app.removed",
  "installation.added",
  "installation.removed",
  "installation.deleted",
  "installation.suspended",
  "installation.unsuspended",
  "repository.created",
  "repository.linked",
  "repository.unlinked",
] as const;
export type GithubActionKind = (typeof GITHUB_ACTIONS)[number];

/** One line of the record of GitHub actions (Settings → GitHub). `by` is null for GitHub's own events. */
export const githubActionSchema = z.object({
  id: z.string(),
  action: z.string(),
  target: z.string(),
  by: refSchema.nullable(),
  createdAt: z.string(),
});
export type GithubAction = z.infer<typeof githubActionSchema>;

/** GET /github/connection (administrators). */
export const githubConnectionSchema = z.object({
  setup: githubSetupSchema,
  installations: z.array(githubInstallationSchema),
  unclaimed: z.array(githubUnclaimedSchema),
  actions: z.array(githubActionSchema),
});
export type GithubConnection = z.infer<typeof githubConnectionSchema>;

export const githubRepositorySchema = z.object({
  /** GitHub's repository id. */
  id: z.number().int(),
  name: z.string(),
  fullName: z.string(),
  owner: z.string(),
  description: z.string().nullable(),
  private: z.boolean(),
  archived: z.boolean(),
  isTemplate: z.boolean(),
  url: z.string(),
  defaultBranch: z.string().nullable(),
  pushedAt: z.string().nullable(),
  /** The CRM installation it is reached through. */
  installation: z.object({ id: z.string(), login: z.string() }),
  platform: platformRefSchema.nullable(),
});
export type GithubRepository = z.infer<typeof githubRepositorySchema>;

/** GET /github/repositories */
export const githubRepositoryListSchema = z.object({
  items: z.array(githubRepositorySchema),
  /** Organizations whose repositories could not be read (suspended, removed, GitHub unreachable). */
  failed: z.array(z.string()),
});
export type GithubRepositoryList = z.infer<typeof githubRepositoryListSchema>;

/** GitHub's rules for a repository name. */
export const githubRepoName = z
  .string({ required_error: ERROR_CODES.required })
  .trim()
  .min(1, ERROR_CODES.required)
  .max(100, ERROR_CODES.tooLong)
  .regex(/^[A-Za-z0-9._-]+$/, ERROR_CODES.invalid)
  .refine((value) => value !== "." && value !== "..", ERROR_CODES.invalid);

/** POST /github/repositories (GITHUB MANAGE). */
export const createGithubRepositorySchema = z.object({
  installationId: idSchema,
  name: githubRepoName,
  description: optionalText(350),
  private: z.boolean().default(true),
  /** "owner/name" of a template repository the App can read, or empty. */
  template: z
    .string()
    .trim()
    .max(200)
    .regex(/^([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?$/, ERROR_CODES.invalid)
    .optional()
    .transform((value) => value || null),
  platformId: idSchema.nullable().optional(),
});
export type CreateGithubRepositoryInput = z.input<typeof createGithubRepositorySchema>;

/** PUT /github/repositories/:id/platform (GITHUB MANAGE). null unlinks. */
export const linkGithubRepositorySchema = z.object({ installationId: idSchema, platformId: idSchema.nullable() });
export type LinkGithubRepositoryInput = z.input<typeof linkGithubRepositorySchema>;

/**
 * POST /github/app/registration (administrators): start registering the App on GitHub. The browser then posts
 * `manifest` to `url`; GitHub shows the App for confirmation and comes back with a one-time code.
 */
export const startGithubAppSchema = z.object({
  /** The organization that will own the App; empty for the signed-in person's own GitHub account. */
  organization: z
    .string()
    .trim()
    .transform((value) => value.replace(/^@/, ""))
    .pipe(z.string().regex(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))?$/, ERROR_CODES.invalid))
    .optional()
    .transform((value) => value || null),
});
export type StartGithubAppInput = z.input<typeof startGithubAppSchema>;
export const githubAppRegistrationSchema = z.object({ url: z.string(), manifest: z.string() });
export type GithubAppRegistration = z.infer<typeof githubAppRegistrationSchema>;

/** POST /github/app (administrators): exchange GitHub's code for the App. */
export const finishGithubAppSchema = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/), state: z.string().min(1).max(1000) });
export type FinishGithubAppInput = z.input<typeof finishGithubAppSchema>;

/** POST /github/installations/claim (administrators): add an unclaimed installation to this workspace. */
export const claimGithubInstallationSchema = z.object({ installationId: z.number().int().positive() });
export type ClaimGithubInstallationInput = z.input<typeof claimGithubInstallationSchema>;
