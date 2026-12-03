import { z } from "zod";
import { amount, crmLocaleSchema, currencySchema, ERROR_CODES, idSchema, optionalDate, optionalEmail, optionalText, pageQuery, refSchema, text } from "./common";

/**
 * Payments. CUSTOMER: money a customer pays Kouland, asked for with a Square payment link (the customer pays online
 * and Square tells the CRM) or recorded by hand. EMPLOYEE: money Kouland pays an employee outside a pay run (a bonus,
 * a reimbursement, an advance…), always recorded by hand: Square has no way to send money to a person.
 */
export const PAYMENT_PARTIES = ["CUSTOMER", "EMPLOYEE"] as const;
export const paymentPartySchema = z.enum(PAYMENT_PARTIES);
export type PaymentParty = z.infer<typeof paymentPartySchema>;

/** MANUAL: recorded by hand. SQUARE: a Square payment link the customer pays online. */
export const PAYMENT_PROVIDERS = ["MANUAL", "SQUARE"] as const;
export const paymentProviderSchema = z.enum(PAYMENT_PROVIDERS);
export type PaymentProvider = z.infer<typeof paymentProviderSchema>;

export const PAYMENT_STATUSES = ["PENDING", "PAID", "CANCELLED"] as const;
export const paymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

/** How the money was paid. SQUARE: through Square (a payment link, Square Point of Sale, Square Payroll…). */
export const PAYMENT_METHODS = ["CASH", "CHECK", "BANK_TRANSFER", "CARD", "SQUARE", "OTHER"] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

/** "P-1042" */
export const paymentNumber = (number: number) => `P-${number}`;

export const paymentSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  party: paymentPartySchema,
  /** Null when the customer or employee was deleted since (partyName keeps the name). */
  customer: refSchema.nullable(),
  employee: refSchema.nullable(),
  partyName: z.string(),
  /** The customer's email, to send them the payment link. */
  customerEmail: z.string().nullable(),
  provider: paymentProviderSchema,
  status: paymentStatusSchema,
  method: paymentMethodSchema.nullable(),
  amount: z.number(),
  currency: z.string(),
  description: z.string(),
  reference: z.string().nullable(),
  notes: z.string().nullable(),
  /** YYYY-MM-DD */
  paidOn: z.string().nullable(),
  paidAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  /** The Square page where the customer pays (provider SQUARE, until paid or cancelled). */
  payUrl: z.string().nullable(),
  /** Square's receipt, once paid through Square. */
  receiptUrl: z.string().nullable(),
  /** Last time the link was emailed to the customer. */
  sentAt: z.string().nullable(),
  createdBy: refSchema.nullable(),
  createdAt: z.string(),
});
export type Payment = z.infer<typeof paymentSchema>;

/** What a payment that is already paid says: how, when, and a check or receipt number. */
const paidFields = {
  method: paymentMethodSchema,
  paidOn: optionalDate.refine((value) => value !== null, ERROR_CODES.required),
  reference: optionalText(120),
};

/**
 * POST /payments.
 * - A customer: `provider` SQUARE makes a Square payment link (`sendEmail` also emails it to the customer), or
 *   MANUAL records it by hand: already paid (`paid`, with how and when) or to be marked paid later.
 * - An employee: always MANUAL.
 */
export const createPaymentSchema = z
  .object({
    party: paymentPartySchema,
    customerId: idSchema.optional(),
    employeeId: idSchema.optional(),
    amount: amount.refine((value) => value > 0, ERROR_CODES.amount),
    currency: currencySchema,
    description: text(200),
    notes: optionalText(2000),
    provider: paymentProviderSchema.default("MANUAL"),
    /** MANUAL: the money has already changed hands. */
    paid: z.boolean().default(false),
    method: paymentMethodSchema.optional(),
    paidOn: optionalDate,
    reference: optionalText(120),
    /** SQUARE: email the link to the customer right away. */
    sendEmail: z.boolean().default(false),
    /** Language of that email. */
    locale: crmLocaleSchema.default("en"),
  })
  .superRefine((value, ctx) => {
    if (value.party === "CUSTOMER" && !value.customerId) ctx.addIssue({ code: "custom", path: ["customerId"], message: ERROR_CODES.required });
    if (value.party === "EMPLOYEE" && !value.employeeId) ctx.addIssue({ code: "custom", path: ["employeeId"], message: ERROR_CODES.required });
    if (value.party === "EMPLOYEE" && value.provider === "SQUARE") ctx.addIssue({ code: "custom", path: ["provider"], message: ERROR_CODES.invalid });
    if (value.provider === "MANUAL" && value.paid) {
      if (!value.method) ctx.addIssue({ code: "custom", path: ["method"], message: ERROR_CODES.required });
      if (!value.paidOn) ctx.addIssue({ code: "custom", path: ["paidOn"], message: ERROR_CODES.required });
    }
  });
export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

/** POST /payments/:id/paid: a pending payment was paid outside the CRM (or outside Square). */
export const markPaidSchema = z.object(paidFields);
export type MarkPaidInput = z.input<typeof markPaidSchema>;

/** POST /payments/:id/send: emails the Square link to the customer (to `email`, else the customer's own). */
export const sendPaymentSchema = z.object({ email: optionalEmail, locale: crmLocaleSchema.default("en") });
export type SendPaymentInput = z.input<typeof sendPaymentSchema>;

/** PATCH /payments/:id: staff's notes. */
export const updatePaymentSchema = z.object({ notes: optionalText(2000) });
export type UpdatePaymentInput = z.input<typeof updatePaymentSchema>;

/** GET /payments */
export const paymentListQuerySchema = z.object({
  ...pageQuery,
  party: paymentPartySchema.optional(),
  status: paymentStatusSchema.optional(),
  customerId: idSchema.optional(),
  employeeId: idSchema.optional(),
});
export type PaymentListQuery = z.input<typeof paymentListQuerySchema>;

/**
 * GET /payments/mine: a payment to the signed-in person (their account is linked to an employee record), for My HR.
 * Read-only and without the internal notes or who recorded it; cancelled payments are left out.
 */
export const myPaymentSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  status: paymentStatusSchema,
  method: paymentMethodSchema.nullable(),
  amount: z.number(),
  currency: z.string(),
  description: z.string(),
  reference: z.string().nullable(),
  paidOn: z.string().nullable(),
  createdAt: z.string(),
});
export type MyPayment = z.infer<typeof myPaymentSchema>;

/** GET /payments/setup: whether Square payment links can be made, and where Square sends its events. */
export const paymentSetupSchema = z.object({
  square: z.object({
    enabled: z.boolean(),
    /** Square's test environment: links take test cards only. */
    sandbox: z.boolean(),
    /** Square's webhook signature key is set, so paid links are marked paid on their own. */
    webhookReady: z.boolean(),
    webhookUrl: z.string(),
  }),
});
export type PaymentSetup = z.infer<typeof paymentSetupSchema>;
