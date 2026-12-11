import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

/** The website's "Other" choice: the request is about no particular platform and goes to the primary workspace. */
export const WEBSITE_OTHER_PLATFORM = "other";

/**
 * The platform a website request is about: a platform id from GET /support/platforms, or "other". Required, so every
 * request reaches the business (workspace) that runs that platform. Parsed to the platform id, or null for "other".
 */
export const websitePlatformSchema = z
  .string({ required_error: "Choose a platform" })
  .trim()
  .min(1, "Choose a platform")
  .max(40)
  .transform((value) => (value === WEBSITE_OTHER_PLATFORM ? null : value));

/** Public contact form on the corporate website: POST /contact. */
export const createContactMessageSchema = z.object({
  platformId: websitePlatformSchema,
  name: z.string().trim().min(2, "Enter your name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
  phone: optionalText(40),
  company: optionalText(160),
  subject: optionalText(160),
  message: z.string().trim().min(10, "Tell us a little more (at least 10 characters)").max(5000),
});
/** What the form sends (before trimming). */
export type CreateContactMessageInput = z.input<typeof createContactMessageSchema>;
/** What the API stores (after validation). */
export type CreateContactMessage = z.output<typeof createContactMessageSchema>;

export const contactMessageReceiptSchema = z.object({
  id: z.string(),
  createdAt: z.string().datetime(),
});
export type ContactMessageReceipt = z.infer<typeof contactMessageReceiptSchema>;
