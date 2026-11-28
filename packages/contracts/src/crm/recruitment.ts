import { z } from "zod";
import { APPLICATION_AREAS, EMPLOYMENT_TYPES, EXPERIENCE_LEVELS, WORK_MODES } from "../careers";
import { idSchema, pageQuery, refSchema, text } from "./common";

// ---- Recruitment: job applications sent through the website's careers form ----

export const APPLICATION_STATUSES = ["NEW", "REVIEWING", "INTERVIEW", "OFFER", "HIRED", "REJECTED"] as const;
export const applicationStatusSchema = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;
/** HIRED and REJECTED close an application. */
export const OPEN_APPLICATION_STATUSES: readonly ApplicationStatus[] = ["NEW", "REVIEWING", "INTERVIEW", "OFFER"];

export const applicationSummarySchema = z.object({
  id: z.string(),
  fullName: z.string(),
  email: z.string(),
  position: z.string(),
  area: z.enum(APPLICATION_AREAS),
  experienceLevel: z.enum(EXPERIENCE_LEVELS),
  city: z.string(),
  country: z.string(),
  status: applicationStatusSchema,
  assignee: refSchema.nullable(),
  createdAt: z.string(),
});
export type ApplicationSummary = z.infer<typeof applicationSummarySchema>;

export const APPLICATION_VIEWS = ["open", "mine", "unassigned", "closed", "all"] as const;

/** GET /recruitment/applications */
export const applicationListQuerySchema = z.object({
  ...pageQuery,
  view: z.enum(APPLICATION_VIEWS).default("open"),
  status: applicationStatusSchema.optional(),
  area: z.enum(APPLICATION_AREAS).optional(),
});
export type ApplicationListQuery = z.input<typeof applicationListQuerySchema>;

export const applicationListSchema = z.object({
  items: z.array(applicationSummarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** How many applications are in each status (whatever the filters), for the tabs. */
  counts: z.record(applicationStatusSchema, z.number().int()),
});
export type ApplicationList = z.infer<typeof applicationListSchema>;

export const applicationEventSchema = z.object({
  id: z.string(),
  type: z.enum(["NOTE", "STATUS", "ASSIGNED"]),
  body: z.string().nullable(),
  data: z.record(z.unknown()).nullable(),
  user: refSchema.nullable(),
  createdAt: z.string(),
});
export type ApplicationEvent = z.infer<typeof applicationEventSchema>;

/** GET /recruitment/applications/:id: every answer of the form, the CV's details (not its content) and the history. */
export const applicationDetailSchema = applicationSummarySchema.extend({
  phone: z.string(),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  workMode: z.enum(WORK_MODES),
  skills: z.string(),
  motivation: z.string(),
  linkedinUrl: z.string().nullable(),
  portfolioUrl: z.string().nullable(),
  availableFrom: z.string(),
  salaryExpectation: z.string().nullable(),
  locale: z.string(),
  consentAt: z.string(),
  cv: z.object({ fileName: z.string(), mimeType: z.string(), size: z.number().int() }),
  events: z.array(applicationEventSchema),
});
export type ApplicationDetail = z.infer<typeof applicationDetailSchema>;

/** PATCH /recruitment/applications/:id */
export const updateApplicationSchema = z.object({
  status: applicationStatusSchema.optional(),
  assigneeId: idSchema.nullable().optional(),
});
export type UpdateApplicationInput = z.input<typeof updateApplicationSchema>;

/** POST /recruitment/applications/:id/notes */
export const applicationNoteSchema = z.object({ body: text(5000) });
export type ApplicationNoteInput = z.input<typeof applicationNoteSchema>;
