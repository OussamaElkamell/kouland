import { z } from "zod";
import { ERROR_CODES, idSchema, optionalPhone, optionalText, pageQuery, phoneSchema, platformRefSchema, refSchema, text } from "./common";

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
// ---- Phone menu (IVR) ----

export const MENU_LANGUAGES = ["en", "fr", "es"] as const;
export const menuLanguageSchema = z.enum(MENU_LANGUAGES);
export type MenuLanguage = z.infer<typeof menuLanguageSchema>;

/** One key of the menu: rings a department (its members with phone access), or a fixed number. */
export const phoneMenuOptionSchema = z
  .object({
    digit: z.string().regex(/^[1-9]$/, ERROR_CODES.invalid),
    /** Read to the caller: "For {label}, press {digit}". */
    label: text(60),
    departmentId: idSchema.nullish().transform((v) => v ?? null),
    number: optionalPhone,
  })
  .refine((option) => Boolean(option.departmentId) !== Boolean(option.number), { message: ERROR_CODES.required, path: ["departmentId"] });
export type PhoneMenuOption = z.output<typeof phoneMenuOptionSchema>;

/**
 * What callers hear first. Off: calls ring as before (the customer's employee, then the default number). On: the
 * greeting and the options; no key (twice) goes on as if the menu were off. Voicemail: when nobody answers, the caller
 * can leave a message, played back on the call in the CRM.
 */
export const phoneMenuSchema = z
  .object({
    enabled: z.boolean().default(false),
    language: menuLanguageSchema.default("en"),
    greeting: optionalText(400).transform((v) => v ?? ""),
    options: z.array(phoneMenuOptionSchema).max(9).default([]),
    voicemail: z.boolean().default(false),
    voicemailPrompt: optionalText(300).transform((v) => v ?? ""),
  })
  .refine((menu) => new Set(menu.options.map((o) => o.digit)).size === menu.options.length, { message: ERROR_CODES.invalid, path: ["options"] })
  .refine((menu) => !menu.enabled || menu.options.length > 0, { message: ERROR_CODES.required, path: ["options"] });
export type PhoneMenu = z.output<typeof phoneMenuSchema>;
export type PhoneMenuInput = z.input<typeof phoneMenuSchema>;

/**
 * FreePBX plays recordings, not text: each message is a FreePBX System Recording, named as Asterisk knows it
 * (e.g. "custom/main-menu"). Letters, digits, "-", "_" and "/" only.
 */
export const soundNameSchema = z
  .string()
  .trim()
  .max(120, ERROR_CODES.tooLong)
  .regex(/^[A-Za-z0-9_\-/]*$/, ERROR_CODES.invalid)
  .transform((value) => value || null);

/**
 * FreePBX recordings for what callers hear. Empty: Asterisk's own English message where there is one (voicemail,
 * nobody available, hold, goodbye, wrong key); the menu and the recording notice have none, so without a recording
 * the menu is skipped and the notice is not played.
 */
export const phonePromptsSchema = z.object({
  /** The department menu: the greeting and every option ("For sales, press 1…"). */
  menu: soundNameSchema.nullable().default(null),
  /** "This call may be recorded." */
  recorded: soundNameSchema.nullable().default(null),
  voicemail: soundNameSchema.nullable().default(null),
  nobody: soundNameSchema.nullable().default(null),
  hold: soundNameSchema.nullable().default(null),
  thanks: soundNameSchema.nullable().default(null),
  invalid: soundNameSchema.nullable().default(null),
});
export type PhonePrompts = z.output<typeof phonePromptsSchema>;

/** Which phone system the server uses (PHONE_PROVIDER): Twilio, or the company's own FreePBX server. */
export const PHONE_PROVIDERS = ["twilio", "freepbx"] as const;
export const phoneProviderSchema = z.enum(PHONE_PROVIDERS);
export type PhoneProvider = z.infer<typeof phoneProviderSchema>;

/**
 * When a number belongs to several platforms: MENU asks the caller to choose; RECOGNIZE picks the platform of the
 * caller's customer record, and asks only when that does not settle it.
 */
export const NUMBER_PLATFORM_MODES = ["MENU", "RECOGNIZE"] as const;
export const numberPlatformModeSchema = z.enum(NUMBER_PLATFORM_MODES);
export type NumberPlatformMode = z.infer<typeof numberPlatformModeSchema>;

/**
 * A phone number of the workspace. Linked to one platform (calls and texts are about it), several (see
 * NumberPlatformMode), or none (the main line). Outgoing calls and texts use the number of the customer's platform,
 * else the default number.
 */
export const phoneNumberSchema = z.object({
  id: z.string(),
  number: z.string(),
  label: z.string().nullable(),
  isDefault: z.boolean(),
  platformMode: numberPlatformModeSchema,
  platforms: z.array(platformRefSchema),
  /** FreePBX: the recording that lists the platforms (several platforms, MENU or unrecognised callers). */
  platformPrompt: z.string().nullable().default(null),
});
export type PhoneNumber = z.infer<typeof phoneNumberSchema>;

/** POST /settings/phone/numbers and PATCH /settings/phone/numbers/:id */
export const phoneNumberInputSchema = z.object({
  number: phoneSchema,
  label: optionalText(80),
  isDefault: z.boolean().default(false),
  platformMode: numberPlatformModeSchema.default("MENU"),
  platformIds: z.array(idSchema).max(9, ERROR_CODES.invalid).default([]),
  platformPrompt: soundNameSchema.optional(),
});
export type PhoneNumberInput = z.input<typeof phoneNumberInputSchema>;

export const phoneSettingsSchema = z.object({
  provider: phoneProviderSchema.default("twilio"),
  /** FreePBX: the server is set up (FREEPBX_* variables) and the CRM is connected to it now. */
  pbx: z
    .object({ configured: z.boolean(), connected: z.boolean(), app: z.string(), browserCalls: z.boolean() })
    .nullable()
    .default(null),
  prompts: phonePromptsSchema.default({}),
  /** The provider's account is set up on the server. */
  configured: z.boolean(),
  /** The workspace's numbers; empty means the server's single number (TWILIO_PHONE_NUMBER) is the main line. */
  numbers: z.array(phoneNumberSchema).default([]),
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
  menu: phoneMenuSchema,
  /** Answered calls are recorded (both sides), and callers hear "This call may be recorded". */
  recordCalls: z.boolean(),
  /** The TwiML App's "Voice configuration" address. */
  browserVoiceUrl: z.string(),
});
export type PhoneSettings = z.infer<typeof phoneSettingsSchema>;

/** PUT /settings/phone */
export const updatePhoneSettingsSchema = z.object({
  fallbackNumber: optionalPhone,
  ringSeconds: z.coerce.number().int().min(10, ERROR_CODES.invalid).max(60, ERROR_CODES.invalid).default(20),
  menu: phoneMenuSchema.optional(),
  /** Left out: unchanged. */
  recordCalls: z.boolean().optional(),
  /** FreePBX recordings; left out: unchanged. */
  prompts: phonePromptsSchema.optional(),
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
  /** The platform the call is about: the number's platform, or the one the caller chose. */
  platform: platformRefSchema.nullable().default(null),
  notes: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  /** Seconds of the voicemail the caller left, played from GET /calls/:id/voicemail; null when none. */
  voicemailSec: z.number().int().nullable(),
  /** Seconds of the call's recording (call recording on), played from GET /calls/:id/recording; null when none. */
  recordingSec: z.number().int().nullable(),
});
export type Call = z.infer<typeof callSchema>;

export const CALL_FILTERS = ["all", "mine", "missed", "unknown"] as const;
export const callListQuerySchema = z.object({
  ...pageQuery,
  filter: z.enum(CALL_FILTERS).default("all"),
  customerId: idSchema.optional(),
});
export type CallListQuery = z.input<typeof callListQuerySchema>;

/** GET /calls/transfer-targets: where an incoming call can be transferred. */
export const transferTargetsSchema = z.object({
  /** Departments with at least one person who can take calls. */
  departments: z.array(refSchema),
  /** People who can take calls (not the person asking). */
  people: z.array(refSchema),
});
export type TransferTargets = z.infer<typeof transferTargetsSchema>;

/** POST /calls/:id/transfer: a department or a person, not both. */
export const transferCallSchema = z
  .object({ departmentId: idSchema.nullish(), userId: idSchema.nullish() })
  .refine((input) => Boolean(input.departmentId) !== Boolean(input.userId), { message: ERROR_CODES.required, path: ["target"] });
export type TransferCallInput = z.input<typeof transferCallSchema>;

/** POST /calls: rings the employee's own phone, then connects the customer. */
/** A call to a customer, or to any number typed on the keypad (linked to the customer with that number, if any). */
/** `platformId`: call from that platform's number (else the customer's platform, else the default number). */
export const startCallSchema = z.object({ customerId: idSchema.nullish(), to: phoneSchema, platformId: idSchema.nullish() });
export type StartCallInput = z.input<typeof startCallSchema>;

/** One entry of RTCPeerConnection's iceServers. */
export const iceServerSchema = z.object({
  urls: z.union([z.string(), z.array(z.string())]),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export type IceServer = z.infer<typeof iceServerSchema>;

/**
 * GET /calls/browser: what the CRM needs to be a phone in the browser. Twilio: a Voice SDK token. FreePBX: the
 * account's extension, signed in over WebSocket (SIP over WSS) with its password.
 */
export const browserPhoneSchema = z.object({
  enabled: z.boolean(),
  provider: phoneProviderSchema.default("twilio"),
  identity: z.string().nullable(),
  token: z.string().nullable(),
  expiresAt: z.string().nullable(),
  sip: z
    .object({
      wssUrl: z.string(),
      domain: z.string(),
      extension: z.string(),
      password: z.string(),
      /** STUN/TURN servers for the call audio (a TURN relay, so the PBX needs no open ports). */
      iceServers: z.array(iceServerSchema).default([]),
    })
    .nullable()
    .default(null),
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
export const sendSmsSchema = z.object({ customerId: idSchema.nullish(), to: phoneSchema, body: text(1600), platformId: idSchema.nullish() });
export type SendSmsInput = z.input<typeof sendSmsSchema>;
