import { z } from "zod";
import { ERROR_CODES, idSchema, optionalPhone, optionalText, pageQuery, phoneSchema, refSchema, text } from "./common";

// ---- Email: shared company inboxes (Google Workspace or Microsoft 365) ----

export const EMAIL_PROVIDERS = ["GOOGLE", "MICROSOFT"] as const;
export const emailProviderSchema = z.enum(EMAIL_PROVIDERS);
export type EmailProvider = z.infer<typeof emailProviderSchema>;

/** A shared inbox, as the people allowed to use it see it. */
export const inboxSchema = z.object({
  id: z.string(),
  /** Shown in the CRM, e.g. "Support". */
  name: z.string(),
  address: z.string(),
  provider: emailProviderSchema,
  /** The sign-in stopped working: an administrator must connect it again. */
  needsReconnect: z.boolean(),
});
export type Inbox = z.infer<typeof inboxSchema>;

/** GET /email/inboxes: the inboxes the signed-in person may use. */
export const myInboxesSchema = z.object({ items: z.array(inboxSchema) });
export type MyInboxes = z.infer<typeof myInboxesSchema>;

/** One inbox in Settings → Emails (administrators). */
export const inboxSettingsSchema = inboxSchema.extend({
  /** The account that signed in (the mailbox itself, or an account with access to a Microsoft shared mailbox). */
  signedInAs: z.string(),
  userIds: z.array(z.string()),
  departmentIds: z.array(z.string()),
  /** Emails up to this time were checked for customers' history. */
  syncedUntil: z.string().nullable(),
  createdAt: z.string(),
});
export type InboxSettings = z.infer<typeof inboxSettingsSchema>;

/** GET /email/settings */
export const emailSettingsSchema = z.object({
  /** Providers set up on the server (their OAuth app ids are configured). */
  available: z.array(emailProviderSchema),
  /** The sign-in return addresses to register in Google Cloud and Microsoft Entra. */
  redirectUris: z.object({ GOOGLE: z.string(), MICROSOFT: z.string() }),
  inboxes: z.array(inboxSettingsSchema),
});
export type EmailSettings = z.infer<typeof emailSettingsSchema>;

/** PATCH /email/inboxes/:id */
export const updateInboxSchema = z.object({
  name: text(80),
  userIds: z.array(idSchema).max(500).default([]),
  departmentIds: z.array(idSchema).max(200).default([]),
});
export type UpdateInboxInput = z.input<typeof updateInboxSchema>;

/** GET /email/connect/:provider: opens the provider's sign-in to connect (or reconnect) an inbox. */
export const connectInboxQuerySchema = z.object({
  name: z.string().trim().max(80).optional(),
  /** Microsoft only: a shared mailbox the signing-in account has access to. Empty: the account's own mailbox. */
  shared: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .optional()
    .transform((value) => (value ? value : undefined))
    .refine((value) => value === undefined || z.string().email().safeParse(value).success, ERROR_CODES.email),
  /** Reconnects this inbox instead of adding one. */
  inbox: idSchema.optional(),
});
export type ConnectInboxQuery = z.input<typeof connectInboxQuerySchema>;

export const emailAddressSchema = z.object({ name: z.string().nullable(), email: z.string() });
export type EmailAddress = z.infer<typeof emailAddressSchema>;

export const emailSummarySchema = z.object({
  id: z.string(),
  threadId: z.string().nullable(),
  subject: z.string(),
  from: emailAddressSchema,
  to: z.array(emailAddressSchema),
  date: z.string(),
  snippet: z.string(),
  /** Sent from the inbox (otherwise received). */
  outgoing: z.boolean(),
  inbox: refSchema,
  /** The customer the other side of the email is, when their address is known to the CRM. */
  customer: refSchema.nullable(),
});
export type EmailSummary = z.infer<typeof emailSummarySchema>;

/** GET /email/inboxes/:id/messages */
export const inboxMessagesQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value ? value : undefined)),
  /** `nextPage` of the previous answer. */
  page: z.string().max(2000).optional(),
});
export type InboxMessagesQuery = z.input<typeof inboxMessagesQuerySchema>;

export const inboxMessagesSchema = z.object({ items: z.array(emailSummarySchema), nextPage: z.string().nullable() });
export type InboxMessages = z.infer<typeof inboxMessagesSchema>;

/** GET /customers/:id/emails: emails between the customer's addresses and the inboxes the person may use. */
export const customerEmailsSchema = z.object({
  inboxes: z.array(inboxSchema),
  /** The customer's addresses that were searched. */
  addresses: z.array(z.string()),
  items: z.array(emailSummarySchema),
  /** Inboxes that could not be read (they need to be connected again). */
  failed: z.array(refSchema),
});
export type CustomerEmails = z.infer<typeof customerEmailsSchema>;

/** GET /email/inboxes/:id/messages/:messageId */
export const emailMessageSchema = emailSummarySchema.extend({
  cc: z.array(emailAddressSchema),
  /** HTML body: shown in a sandboxed frame (no scripts). */
  html: z.string().nullable(),
  text: z.string().nullable(),
  /** Link to open it in Gmail or Outlook. */
  webLink: z.string().nullable(),
});
export type EmailMessage = z.infer<typeof emailMessageSchema>;

const emailAddress = z.string().trim().toLowerCase().min(1, ERROR_CODES.required).max(254, ERROR_CODES.tooLong).email(ERROR_CODES.email);

/** POST /email/inboxes/:id/messages: a new email from the inbox, or a reply when `replyToId` is set. */
export const sendEmailSchema = z.object({
  to: emailAddress,
  cc: z
    .string()
    .trim()
    .max(1000, ERROR_CODES.tooLong)
    .optional()
    .transform((value) => (value ? value.split(/[,;\s]+/).filter(Boolean) : []))
    .refine((list) => list.every((item) => z.string().email().safeParse(item).success), ERROR_CODES.email),
  subject: text(300),
  body: text(20000),
  replyToId: z.string().trim().max(300).optional(),
});
export type SendEmailInput = z.input<typeof sendEmailSchema>;

/** POST /customers/:id/emails: the same, choosing the inbox it is sent from. */
export const sendCustomerEmailSchema = sendEmailSchema.extend({ inboxId: idSchema });
export type SendCustomerEmailInput = z.input<typeof sendCustomerEmailSchema>;

// ---- Phone (Twilio): calls and SMS on the company number ----

/** GET /settings/phone (administrators). */
export const phoneSettingsSchema = z.object({
  /** Twilio's account and number are set on the server. */
  configured: z.boolean(),
  companyNumber: z.string().nullable(),
  /** Rings when the caller is unknown, or when the customer's employee does not answer. */
  fallbackNumber: z.string().nullable(),
  /** Seconds each phone rings before the next is tried. */
  ringSeconds: z.number().int(),
  /** Addresses to paste in the Twilio console for the company number. */
  voiceUrl: z.string(),
  smsUrl: z.string(),
  /** "Call status changes" address: tells the CRM when a caller hangs up before anyone answers. */
  statusUrl: z.string(),
  /** Calls in the browser are set up (Twilio API key and TwiML App). */
  browserCalls: z.boolean(),
  /** The TwiML App's "Voice configuration" address. */
  browserVoiceUrl: z.string(),
});
export type PhoneSettings = z.infer<typeof phoneSettingsSchema>;

/** PUT /settings/phone */
export const updatePhoneSettingsSchema = z.object({
  fallbackNumber: optionalPhone,
  ringSeconds: z.coerce.number().int().min(10, ERROR_CODES.invalid).max(60, ERROR_CODES.invalid).default(20),
});
export type UpdatePhoneSettingsInput = z.input<typeof updatePhoneSettingsSchema>;

export const CALL_STATUSES = ["RINGING", "COMPLETED", "MISSED", "FAILED"] as const;
export const callStatusSchema = z.enum(CALL_STATUSES);
export type CallStatus = z.infer<typeof callStatusSchema>;
export const directionSchema = z.enum(["INBOUND", "OUTBOUND"]);
export type Direction = z.infer<typeof directionSchema>;

export const callSchema = z.object({
  id: z.string(),
  direction: directionSchema,
  status: callStatusSchema,
  fromNumber: z.string(),
  toNumber: z.string(),
  durationSec: z.number().int().nullable(),
  customer: refSchema.nullable(),
  user: refSchema.nullable(),
  notes: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type Call = z.infer<typeof callSchema>;

export const CALL_FILTERS = ["all", "mine", "missed", "unknown"] as const;
export const callListQuerySchema = z.object({
  ...pageQuery,
  filter: z.enum(CALL_FILTERS).default("all"),
  customerId: idSchema.optional(),
});
export type CallListQuery = z.input<typeof callListQuerySchema>;

/** POST /calls: rings the employee's own phone, then connects the customer. */
/** A call to a customer, or to any number typed on the keypad (linked to the customer with that number, if any). */
export const startCallSchema = z.object({ customerId: idSchema.nullish(), to: phoneSchema });
export type StartCallInput = z.input<typeof startCallSchema>;

/** GET /calls/browser: what the CRM needs to be a phone in the browser (Twilio Voice SDK). */
export const browserPhoneSchema = z.object({
  enabled: z.boolean(),
  identity: z.string().nullable(),
  token: z.string().nullable(),
  expiresAt: z.string().nullable(),
});
export type BrowserPhone = z.infer<typeof browserPhoneSchema>;

/** PATCH /calls/:id: notes, or the customer an unknown caller turned out to be. */
export const updateCallSchema = z.object({
  notes: optionalText(5000).optional(),
  customerId: idSchema.nullable().optional(),
});
export type UpdateCallInput = z.input<typeof updateCallSchema>;

export const smsSchema = z.object({
  id: z.string(),
  direction: directionSchema,
  fromNumber: z.string(),
  toNumber: z.string(),
  body: z.string(),
  status: z.string(),
  customer: refSchema.nullable(),
  user: refSchema.nullable(),
  createdAt: z.string(),
});
export type Sms = z.infer<typeof smsSchema>;

export const smsListQuerySchema = z.object({ ...pageQuery, customerId: idSchema.optional() });
export type SmsListQuery = z.input<typeof smsListQuerySchema>;

/** POST /sms */
/** An SMS to a customer, or to any number typed on the keypad (linked to the customer with that number, if any). */
export const sendSmsSchema = z.object({ customerId: idSchema.nullish(), to: phoneSchema, body: text(1600) });
export type SendSmsInput = z.input<typeof sendSmsSchema>;
