import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  crmLocaleSchema,
  paymentNumber,
  type createPaymentSchema,
  type markPaidSchema,
  type MyPayment,
  type Page,
  type Payment,
  type paymentListQuerySchema,
  type PaymentSetup,
  type sendPaymentSchema,
  type updatePaymentSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import { platformScope, type AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { publicApiUrl } from "../common/urls";
import { ActivityService } from "../customers/activity.service";
import { CustomerAccess, customerScopeWhere } from "../customers/customer-access";
import { bad, decimal, fullName, hasPayroll } from "../hr/hr-common";
import { MailSender } from "../mail/mail-sender";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { buildPaymentEmail } from "./payment-email";
import {
  createPaymentLink,
  deletePaymentLink,
  orderPayment,
  requireSquare,
  squareConfig,
  squareWebhookKey,
  validSquareRequest,
  type SquarePaymentEvent,
} from "./square";
import { currentWorkspaceId, enterWorkspace, runUnscoped } from "../workspace/context";

const PAYMENT_SELECT = {
  id: true,
  number: true,
  party: true,
  partyName: true,
  provider: true,
  status: true,
  method: true,
  amount: true,
  currency: true,
  description: true,
  reference: true,
  notes: true,
  paidOn: true,
  paidAt: true,
  cancelledAt: true,
  squareLinkId: true,
  squareUrl: true,
  receiptUrl: true,
  sentAt: true,
  createdAt: true,
  customer: { select: { id: true, displayName: true, email: true } },
  employee: { select: { id: true, firstName: true, lastName: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>;

function toPayment(row: PaymentRow): Payment {
  return {
    id: row.id,
    number: row.number,
    party: row.party,
    customer: row.customer ? { id: row.customer.id, name: row.customer.displayName } : null,
    employee: row.employee ? { id: row.employee.id, name: fullName(row.employee) } : null,
    partyName: row.partyName,
    customerEmail: row.customer?.email ?? null,
    provider: row.provider,
    status: row.status,
    method: row.method,
    amount: decimal(row.amount),
    currency: row.currency,
    description: row.description,
    reference: row.reference,
    notes: row.notes,
    paidOn: row.paidOn,
    paidAt: row.paidAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    payUrl: row.status === "PENDING" ? row.squareUrl : null,
    receiptUrl: row.receiptUrl,
    sentAt: row.sentAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Today in the company's time zone, YYYY-MM-DD. */
function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.CRM_TIME_ZONE || "America/Chicago" }).format(new Date());
}

const SQUARE_WEBHOOK_PATH = "/api/webhooks/square";

/**
 * Payments. Customers are asked to pay with a Square payment link (Square's webhook marks it paid) or payments are
 * recorded by hand; payments to employees outside payroll are recorded by hand. Needs PAYMENTS access (the
 * controller checks the level); customer payments follow the account's platforms like customers do, and payments to
 * employees also need Payroll access (VIEW to see them, EDIT to record them).
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomerAccess,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailSender,
  ) {}

  setup(): PaymentSetup {
    const config = squareConfig();
    return {
      square: {
        enabled: Boolean(config),
        sandbox: config?.sandbox ?? false,
        webhookReady: Boolean(config && squareWebhookKey()),
        webhookUrl: `${publicApiUrl()}${SQUARE_WEBHOOK_PATH}`,
      },
    };
  }

  /** Payments the account may see. */
  private visible(user: AuthUser): Prisma.PaymentWhereInput {
    // Payments of a deleted customer (customer null) are only shown to accounts that see every platform.
    const customers: Prisma.PaymentWhereInput = platformScope(user) ? { party: "CUSTOMER", customer: { is: customerScopeWhere(user) } } : { party: "CUSTOMER" };
    return hasPayroll(user, "VIEW") ? { OR: [customers, { party: "EMPLOYEE" }] } : customers;
  }

  private async find(user: AuthUser, id: string): Promise<PaymentRow & { squareOrderId: string | null; customerId: string | null; employeeId: string | null }> {
    const row = await this.prisma.payment.findFirst({
      where: { id, ...this.visible(user) },
      select: { ...PAYMENT_SELECT, squareOrderId: true, customerId: true, employeeId: true },
    });
    if (!row) throw notFound("Payment");
    return row;
  }

  /** Recording or changing a payment to an employee also needs HR (EDIT). */
  private checkEmployeeEdit(user: AuthUser, party: "CUSTOMER" | "EMPLOYEE"): void {
    if (party === "EMPLOYEE" && !hasPayroll(user, "EDIT")) throw new ForbiddenException("Payments to employees also need Payroll access (View and edit).");
  }

  async list(user: AuthUser, query: z.output<typeof paymentListQuerySchema>): Promise<Page<Payment>> {
    const and: Prisma.PaymentWhereInput[] = [this.visible(user)];
    if (query.party) and.push({ party: query.party });
    if (query.status) and.push({ status: query.status });
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.employeeId) and.push({ employeeId: query.employeeId });
    if (query.q) {
      const number = /^p?-?\s*(\d{1,9})$/i.exec(query.q)?.[1];
      and.push({
        OR: [
          { partyName: { contains: query.q, mode: "insensitive" } },
          { description: { contains: query.q, mode: "insensitive" } },
          { reference: { contains: query.q, mode: "insensitive" } },
          ...(number ? [{ number: Number(number) }] : []),
        ],
      });
    }
    const where: Prisma.PaymentWhereInput = { AND: and };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({ where, select: PAYMENT_SELECT, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.payment.count({ where }),
    ]);
    return { items: rows.map(toPayment), total, page: query.page, pageSize: query.pageSize };
  }

  /**
   * Payments to the signed-in person, for My HR: anyone whose account is linked to an employee record, no Payments or
   * HR access needed. Pending and paid ones, newest first.
   */
  async mine(user: AuthUser): Promise<MyPayment[]> {
    const employee = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (!employee) return [];
    const rows = await this.prisma.payment.findMany({
      where: { party: "EMPLOYEE", employeeId: employee.id, status: { not: "CANCELLED" } },
      select: { id: true, number: true, status: true, method: true, amount: true, currency: true, description: true, reference: true, paidOn: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return rows.map((row) => ({ ...row, amount: decimal(row.amount), createdAt: row.createdAt.toISOString() }));
  }

  async get(user: AuthUser, id: string): Promise<Payment> {
    return toPayment(await this.find(user, id));
  }

  private historyEvent(
    row: { customerId: string | null; number: number; amount: Prisma.Decimal | number; currency: string; description: string },
    event: "REQUESTED" | "PAID" | "CANCELLED" | "SENT",
    userId: string | null,
    extra: Prisma.InputJsonObject = {},
    client?: Prisma.TransactionClient,
  ) {
    if (!row.customerId) return Promise.resolve(null);
    return this.activity.record(
      {
        customerId: row.customerId,
        type: "PAYMENT",
        userId,
        data: { event, number: paymentNumber(row.number), amount: typeof row.amount === "number" ? row.amount : decimal(row.amount), currency: row.currency, description: row.description, ...extra },
      },
      client,
    );
  }

  async create(user: AuthUser, input: z.output<typeof createPaymentSchema>): Promise<Payment> {
    this.checkEmployeeEdit(user, input.party);
    let customerId: string | null = null;
    let employeeId: string | null = null;
    let partyName: string;
    let customerEmail: string | null = null;
    if (input.party === "CUSTOMER") {
      const customer = await this.customers.visibleCustomer(user, input.customerId!);
      customerId = customer.id;
      partyName = customer.displayName;
      customerEmail = (await this.prisma.customer.findUnique({ where: { id: customer.id }, select: { email: true } }))?.email ?? null;
    } else {
      const employee = await this.prisma.employee.findUnique({ where: { id: input.employeeId! }, select: { id: true, firstName: true, lastName: true } });
      if (!employee) throw bad("employeeId", "This employee does not exist.");
      employeeId = employee.id;
      partyName = fullName(employee);
    }
    const square = input.provider === "SQUARE" ? requireSquare() : null;
    const paidNow = input.provider === "MANUAL" && input.paid;

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.payment.create({
        data: { workspaceId: currentWorkspaceId(),
          party: input.party,
          customerId,
          employeeId,
          partyName,
          provider: input.provider,
          status: paidNow ? "PAID" : "PENDING",
          method: paidNow ? input.method! : null,
          paidOn: paidNow ? input.paidOn : null,
          paidAt: paidNow ? new Date() : null,
          reference: paidNow ? input.reference : null,
          amount: input.amount,
          currency: input.currency,
          description: input.description,
          notes: input.notes,
          createdById: user.id,
        },
        select: { id: true, number: true },
      });
      // A Square payment's history event is written once the link exists.
      if (!square) await this.historyEvent({ customerId, number: row.number, amount: input.amount, currency: input.currency, description: input.description }, paidNow ? "PAID" : "REQUESTED", user.id, {}, tx);
      return row;
    });

    if (square) {
      try {
        const link = await createPaymentLink(square, {
          idempotencyKey: created.id,
          name: `${paymentNumber(created.number)} · ${input.description}`,
          amount: input.amount,
          currency: input.currency,
          note: `${paymentNumber(created.number)} — ${partyName}`,
          buyerEmail: customerEmail,
        });
        await this.prisma.payment.update({ where: { id: created.id }, data: { squareLinkId: link.id, squareOrderId: link.orderId, squareUrl: link.url } });
      } catch (error) {
        // Nothing to keep: the customer has no link to pay.
        await this.prisma.payment.delete({ where: { id: created.id } }).catch(() => undefined);
        throw error;
      }
      await this.historyEvent({ customerId, number: created.number, amount: input.amount, currency: input.currency, description: input.description }, "REQUESTED", user.id, { square: true });
      if (input.sendEmail && customerEmail) {
        await this.sendLink(user, created.id, customerEmail, input.locale).catch((error: unknown) =>
          this.logger.warn(`Payment ${paymentNumber(created.number)}: the link could not be emailed (${error instanceof Error ? error.message : String(error)}).`),
        );
      }
    }
    return this.get(user, created.id);
  }

  async update(user: AuthUser, id: string, input: z.output<typeof updatePaymentSchema>): Promise<Payment> {
    const row = await this.find(user, id);
    this.checkEmployeeEdit(user, row.party);
    await this.prisma.payment.update({ where: { id }, data: { notes: input.notes } });
    return this.get(user, id);
  }

  /** A pending payment was paid outside the CRM (cash, check, transfer…). A Square link is deleted so it is not paid twice. */
  async markPaid(user: AuthUser, id: string, input: z.output<typeof markPaidSchema>): Promise<Payment> {
    const row = await this.find(user, id);
    this.checkEmployeeEdit(user, row.party);
    if (row.status !== "PENDING") throw new ConflictException("Only a pending payment can be marked paid.");
    if (row.squareLinkId) await deletePaymentLink(requireSquare(), row.squareLinkId);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "PAID", method: input.method, paidOn: input.paidOn, reference: input.reference, paidAt: new Date() },
      });
      if (count === 0) throw new ConflictException("Only a pending payment can be marked paid.");
      await this.historyEvent(row, "PAID", user.id, {}, tx);
    });
    return this.get(user, id);
  }

  /** The payment will not be paid. A Square link stops taking payments. */
  async cancel(user: AuthUser, id: string): Promise<Payment> {
    const row = await this.find(user, id);
    this.checkEmployeeEdit(user, row.party);
    if (row.status !== "PENDING") throw new ConflictException("Only a pending payment can be cancelled.");
    if (row.squareLinkId) {
      // Paid in the meantime (a webhook not received yet): record it instead of cancelling.
      if (row.squareOrderId && (await this.syncFromSquare(row.id, row.squareOrderId))) throw new ConflictException("The customer has already paid this payment.");
      await deletePaymentLink(requireSquare(), row.squareLinkId);
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      if (count === 0) throw new ConflictException("Only a pending payment can be cancelled.");
      await this.historyEvent(row, "CANCELLED", user.id, {}, tx);
    });
    return this.get(user, id);
  }

  /** Deletes the record (a mistake). A pending Square link is deleted first. */
  async remove(user: AuthUser, id: string): Promise<void> {
    const row = await this.find(user, id);
    this.checkEmployeeEdit(user, row.party);
    if (row.status === "PENDING" && row.squareLinkId) await deletePaymentLink(requireSquare(), row.squareLinkId);
    await this.prisma.payment.delete({ where: { id } });
  }

  /** Emails the Square link to the customer. */
  async send(user: AuthUser, id: string, input: z.output<typeof sendPaymentSchema>): Promise<Payment> {
    const row = await this.find(user, id);
    const to = input.email ?? row.customer?.email ?? null;
    if (!to) throw bad("email", "This customer has no email address. Enter one.", "required");
    await this.sendLink(user, id, to, input.locale);
    return this.get(user, id);
  }

  private async sendLink(user: AuthUser, id: string, to: string, locale: string): Promise<void> {
    const row = await this.find(user, id);
    if (row.provider !== "SQUARE" || row.status !== "PENDING" || !row.squareUrl) throw new ConflictException("Only a pending Square payment has a link to send.");
    const email = buildPaymentEmail({
      locale: crmLocaleSchema.catch("en").parse(locale),
      name: row.partyName,
      number: paymentNumber(row.number),
      description: row.description,
      amount: decimal(row.amount),
      currency: row.currency,
      url: row.squareUrl,
    });
    try {
      await this.mail.send({ to: [{ email: to, name: row.partyName }], replyTo: { email: user.email, name: user.name }, tag: "payment-request", ...email });
    } catch (error) {
      throw new BadRequestException(`The email could not be sent (${error instanceof Error ? error.message : String(error)}). Copy the link and send it another way.`);
    }
    await this.prisma.payment.update({ where: { id }, data: { sentAt: new Date() } });
    await this.historyEvent(row, "SENT", user.id, { to });
  }

  /** Asks Square whether a pending link was paid (in case its webhook was missed). */
  async refresh(user: AuthUser, id: string): Promise<Payment> {
    const row = await this.find(user, id);
    if (row.status === "PENDING" && row.squareOrderId) await this.syncFromSquare(row.id, row.squareOrderId);
    return this.get(user, id);
  }

  private async syncFromSquare(id: string, orderId: string): Promise<boolean> {
    const result = await orderPayment(requireSquare(), orderId);
    if (result.paid) await this.paidOnSquare(id, { paymentId: result.paymentId, receiptUrl: null });
    return result.paid;
  }

  /** Records a Square payment once (webhooks are retried and may arrive twice), then tells whoever asked for it. */
  private async paidOnSquare(id: string, square: { paymentId: string | null; receiptUrl: string | null }): Promise<void> {
    const row = await this.prisma.payment.findUnique({ where: { id }, select: { id: true, number: true, customerId: true, amount: true, currency: true, description: true, partyName: true, createdById: true } });
    if (!row) return;
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "PAID", method: "SQUARE", paidOn: today(), paidAt: new Date(), squarePaymentId: square.paymentId, receiptUrl: square.receiptUrl, reference: square.paymentId },
      });
      if (count > 0) await this.historyEvent(row, "PAID", null, { square: true }, tx);
      return count > 0;
    });
    if (!updated) return;
    const money = new Intl.NumberFormat("en-US", { style: "currency", currency: row.currency }).format(decimal(row.amount));
    await this.notifications.notify({
      userIds: [row.createdById],
      type: "PAYMENT_RECEIVED",
      data: { number: paymentNumber(row.number), who: row.partyName, amount: money, title: row.description },
      link: row.customerId ? `/admin/customers/${row.customerId}` : "/admin/payments",
    });
  }

  /**
   * Square's webhook (payment.created / payment.updated). Signed with the subscription's signature key over the
   * subscription's URL and the exact body. A completed payment for one of our links marks it paid.
   */
  async squareWebhook(rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    const key = squareWebhookKey();
    if (!key) throw new ForbiddenException("Square webhooks are not set up (SQUARE_WEBHOOK_SIGNATURE_KEY).");
    const url = `${publicApiUrl()}${SQUARE_WEBHOOK_PATH}`;
    if (!rawBody?.length || !validSquareRequest(key, url, rawBody, signature)) {
      this.logger.warn(`Refused a Square webhook with a bad signature for ${url}. Check PUBLIC_API_URL and SQUARE_WEBHOOK_SIGNATURE_KEY.`);
      throw new ForbiddenException("Invalid Square signature.");
    }
    let event: SquarePaymentEvent;
    try {
      event = JSON.parse(rawBody.toString("utf8")) as SquarePaymentEvent;
    } catch {
      throw new BadRequestException("Invalid JSON.");
    }
    const payment = event.data?.object?.payment;
    if (!event.type?.startsWith("payment.") || payment?.status !== "COMPLETED" || !payment.order_id) return;
    // Square knows nothing of workspaces: the order belongs to one payment, which is in one workspace.
    const orderId = payment.order_id;
    const row = await runUnscoped(() => this.prisma.payment.findUnique({ where: { squareOrderId: orderId }, select: { id: true, status: true, workspaceId: true } }));
    if (!row || row.status !== "PENDING") return;
    enterWorkspace(row.workspaceId);
    await this.paidOnSquare(row.id, { paymentId: payment.id ?? null, receiptUrl: payment.receipt_url ?? null });
  }
}
