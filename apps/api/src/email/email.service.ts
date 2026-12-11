import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { EmailInbox, Prisma } from "@prisma/client";
import {
  levelAllows,
  type connectInboxQuerySchema,
  type CustomerEmails,
  type EmailMessage,
  type EmailProvider,
  type EmailSettings,
  type EmailSummary,
  type Inbox,
  type InboxMessages,
  type inboxMessagesQuerySchema,
  type MyInboxes,
  type sendEmailSchema,
  type updateInboxSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { ActivityService } from "../customers/activity.service";
import { CustomerAccess, customerScopeWhere } from "../customers/customer-access";
import { isUniqueViolation } from "../common/prisma-errors";
import { decryptSecret, encryptSecret, safeEqual, sign } from "../common/secrets";
import { publicApiUrl } from "../common/urls";
import { PrismaService } from "../prisma/prisma.service";
import { GoogleMail, MailboxAuthError, MicrosoftMail, type MailProvider, type RawSummary } from "./providers";
import { currentWorkspaceId } from "../workspace/context";
import { runInWorkspace, runUnscoped } from "../workspace/context";
import { workspaceMembers } from "../workspace/members";

const STATE_TTL_MS = 10 * 60_000;
const PAGE_SIZE = 25;
const SEARCH_LIMIT = 25;
/** When an inbox is connected, the emails of the last 30 days are added to customers' history. */
const BACKFILL_MS = 30 * 24 * 60 * 60_000;
/** Emails checked per inbox and per run of the sync. */
const SYNC_BATCH = 50;
/** An email sent from the CRM is already in the history: the sync recognises it within this time. */
const SENT_MATCH_MS = 3 * 60 * 60_000;

type Ref = { id: string; name: string };

/**
 * Shared company inboxes (Google Workspace or Microsoft 365), connected once by an administrator and given to
 * accounts and departments. Mail is read live from the provider: the Emails page lists an inbox, a customer's page
 * lists the emails with that customer from every inbox the person may use. A background sync adds each email with a
 * known customer to their history once (EmailReference); nothing else of the mail is stored.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  readonly providers: Record<EmailProvider, MailProvider> = { GOOGLE: new GoogleMail(), MICROSOFT: new MicrosoftMail() };

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: CustomerAccess,
    private readonly activity: ActivityService,
  ) {}

  provider(slug: string): MailProvider {
    const id = slug.toUpperCase() as EmailProvider;
    const provider = this.providers[id];
    if (!provider) throw new NotFoundException("Unknown email provider.");
    if (!provider.configured()) throw new BadRequestException(`${id === "GOOGLE" ? "Google" : "Microsoft"} inboxes are not set up on the server.`);
    return provider;
  }

  redirectUri(provider: EmailProvider): string {
    return `${publicApiUrl()}/api/email/oauth/${provider.toLowerCase()}/callback`;
  }

  // ---- Settings (administrators) ----

  async settings(): Promise<EmailSettings> {
    const rows = await this.prisma.emailInbox.findMany({
      orderBy: { name: "asc" },
      include: { users: { select: { userId: true } }, departments: { select: { departmentId: true } } },
    });
    return {
      available: (Object.values(this.providers) as MailProvider[]).filter((p) => p.configured()).map((p) => p.id),
      redirectUris: { GOOGLE: this.redirectUri("GOOGLE"), MICROSOFT: this.redirectUri("MICROSOFT") },
      inboxes: rows.map((row) => ({
        ...toInbox(row),
        signedInAs: row.signedInAs,
        userIds: row.users.map((u) => u.userId),
        departmentIds: row.departments.map((d) => d.departmentId),
        syncedUntil: row.syncedUntil?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /** The provider's consent page. `state` ties the answer to this administrator and expires in 10 minutes. */
  startUrl(user: AuthUser, slug: string, query: z.output<typeof connectInboxQuerySchema>): string {
    const provider = this.provider(slug);
    if (query.shared && provider.id !== "MICROSOFT") throw new BadRequestException("Shared mailboxes are only for Microsoft 365.");
    const payload = Buffer.from(
      JSON.stringify({ u: user.id, w: user.workspaceId, p: provider.id, n: randomBytes(8).toString("hex"), e: Date.now() + STATE_TTL_MS, name: query.name ?? null, shared: query.shared ?? null, inbox: query.inbox ?? null }),
    ).toString("base64url");
    return provider.authorizeUrl(`${payload}.${sign(payload)}`, this.redirectUri(provider.id));
  }

  /** Connects (or reconnects) the inbox the administrator signed in to. */
  async finish(user: AuthUser, slug: string, code: string | undefined, state: string | undefined): Promise<void> {
    const provider = this.provider(slug);
    const [payload, signature] = (state ?? "").split(".");
    if (!payload || !signature || !safeEqual(signature, sign(payload))) throw new BadRequestException("Invalid sign-in state.");
    const data = readState(state);
    if (data.u !== user.id || data.w !== user.workspaceId || data.p !== provider.id || data.e < Date.now()) throw new BadRequestException("This sign-in link expired. Try again.");
    if (!code) throw new BadRequestException("The inbox was not connected.");

    const tokens = await provider.exchange(code, this.redirectUri(provider.id));
    if (!tokens.refreshToken) throw new BadRequestException("The provider gave no lasting access. Remove the CRM from the account's connected apps and try again.");
    const address = (data.shared ?? tokens.email).toLowerCase();
    if (data.shared) {
      // The signed-in account must be able to open the shared mailbox.
      try {
        await provider.list(tokens.accessToken, address, { limit: 1 });
      } catch {
        throw new BadRequestException(`${tokens.email} cannot open ${address}. Give it full access to that mailbox in Microsoft 365, then try again.`);
      }
    }
    const secrets = {
      signedInAs: tokens.email,
      accessTokenEnc: encryptSecret(tokens.accessToken),
      refreshTokenEnc: encryptSecret(tokens.refreshToken),
      expiresAt: tokens.expiresAt,
      needsReconnect: false,
    };
    if (data.inbox) {
      const inbox = await this.prisma.emailInbox.findUnique({ where: { id: data.inbox }, select: { address: true } });
      if (!inbox) throw new BadRequestException("This inbox no longer exists.");
      if (inbox.address !== address) throw new BadRequestException(`Sign in to ${inbox.address} to connect it again (you signed in to ${address}).`);
      await this.prisma.emailInbox.update({ where: { id: data.inbox }, data: secrets });
      return;
    }
    try {
      await this.prisma.emailInbox.upsert({
        where: { address },
        create: { workspaceId: currentWorkspaceId(), name: data.name || address.split("@")[0]!, address, provider: provider.id, syncedUntil: new Date(Date.now() - BACKFILL_MS), ...secrets },
        update: { provider: provider.id, ...(data.name ? { name: data.name } : {}), ...secrets },
      });
    } catch (error) {
      // The extension limits the lookup to this workspace, so an address taken elsewhere fails on create.
      if (isUniqueViolation(error, "address")) throw new BadRequestException(`${address} is already connected in another workspace.`);
      throw error;
    }
  }

  async updateInbox(id: string, input: z.output<typeof updateInboxSchema>): Promise<void> {
    const userIds = [...new Set(input.userIds)];
    const departmentIds = [...new Set(input.departmentIds)];
    if (userIds.length && (await this.prisma.user.count({ where: { id: { in: userIds }, ...workspaceMembers() } })) !== userIds.length) throw bad("userIds", "One of the accounts does not exist.");
    if (departmentIds.length && (await this.prisma.department.count({ where: { id: { in: departmentIds } } })) !== departmentIds.length) throw bad("departmentIds", "One of the departments does not exist.");
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.emailInbox.updateMany({ where: { id }, data: { name: input.name } });
      if (found.count === 0) throw new NotFoundException("Inbox not found.");
      await tx.emailInboxUser.deleteMany({ where: { inboxId: id } });
      await tx.emailInboxDepartment.deleteMany({ where: { inboxId: id } });
      await tx.emailInboxUser.createMany({ data: userIds.map((userId) => ({ inboxId: id, userId })) });
      await tx.emailInboxDepartment.createMany({ data: departmentIds.map((departmentId) => ({ inboxId: id, departmentId })) });
    });
  }

  /** Disconnects the inbox. Emails already in customers' history stay there. */
  async removeInbox(id: string): Promise<void> {
    const { count } = await this.prisma.emailInbox.deleteMany({ where: { id } });
    if (count === 0) throw new NotFoundException("Inbox not found.");
  }

  // ---- Who may use which inbox ----

  /** Administrators use every inbox; others the ones given to them or to one of their departments. */
  private usableWhere(user: AuthUser): Prisma.EmailInboxWhereInput {
    if (user.role === "ADMIN") return {};
    return { OR: [{ users: { some: { userId: user.id } } }, { departments: { some: { department: { members: { some: { userId: user.id } } } } } }] };
  }

  private async usable(user: AuthUser): Promise<EmailInbox[]> {
    return this.prisma.emailInbox.findMany({ where: this.usableWhere(user), orderBy: { name: "asc" } });
  }

  private async inboxFor(user: AuthUser, id: string): Promise<EmailInbox> {
    const inbox = await this.prisma.emailInbox.findFirst({ where: { id, ...this.usableWhere(user) } });
    if (!inbox) throw new NotFoundException("Inbox not found.");
    return inbox;
  }

  async myInboxes(user: AuthUser): Promise<MyInboxes> {
    return { items: (await this.usable(user)).map(toInbox) };
  }

  // ---- Provider access ----

  /** A valid access token for the inbox, refreshed when it is about to expire. */
  private async token(inbox: EmailInbox): Promise<{ provider: MailProvider; token: string }> {
    const provider = this.providers[inbox.provider];
    if (inbox.needsReconnect) throw reconnect(inbox);
    if (inbox.expiresAt.getTime() > Date.now() + 60_000) return { provider, token: decryptSecret(inbox.accessTokenEnc) };
    try {
      const tokens = await provider.refresh(decryptSecret(inbox.refreshTokenEnc));
      await this.prisma.emailInbox.update({
        where: { id: inbox.id },
        data: { accessTokenEnc: encryptSecret(tokens.accessToken), expiresAt: tokens.expiresAt, ...(tokens.refreshToken ? { refreshTokenEnc: encryptSecret(tokens.refreshToken) } : {}) },
      });
      return { provider, token: tokens.accessToken };
    } catch (error) {
      throw await this.failed(inbox, error);
    }
  }

  /** A refused sign-in marks the inbox for reconnection; other errors pass through. */
  private async failed(inbox: EmailInbox, error: unknown): Promise<unknown> {
    if (!(error instanceof MailboxAuthError)) return error;
    await this.prisma.emailInbox.update({ where: { id: inbox.id }, data: { needsReconnect: true } });
    return reconnect(inbox);
  }

  private async run<T>(inbox: EmailInbox, work: (provider: MailProvider, token: string) => Promise<T>): Promise<T> {
    const { provider, token } = await this.token(inbox);
    try {
      return await work(provider, token);
    } catch (error) {
      throw await this.failed(inbox, error);
    }
  }

  // ---- Customers behind addresses ----

  private async inboxAddresses(): Promise<Set<string>> {
    return new Set((await this.prisma.emailInbox.findMany({ select: { address: true } })).map((i) => i.address));
  }

  /** The other side of an email: who sent it, or who it was sent to. */
  private counterpart(message: RawSummary, ours: Set<string>): string[] {
    const list = message.outgoing ? [...message.to, ...message.cc] : [message.from];
    return [...new Set(list.map((a) => a.email.toLowerCase()).filter((email) => email && !ours.has(email)))];
  }

  /** Customers (or their contacts) with these addresses, within what `user` may see. */
  private async customersByAddress(addresses: string[], user: AuthUser | null): Promise<Map<string, Ref>> {
    const map = new Map<string, Ref>();
    if (addresses.length === 0) return map;
    const rows = await this.prisma.customer.findMany({
      where: { AND: [{ OR: [{ email: { in: addresses } }, { contacts: { some: { email: { in: addresses } } } }] }, user ? customerScopeWhere(user) : {}] },
      select: { id: true, displayName: true, email: true, contacts: { select: { email: true } } },
      take: 500,
    });
    for (const row of rows) {
      for (const email of [row.email, ...row.contacts.map((c) => c.email)]) {
        const key = email?.toLowerCase();
        if (key && addresses.includes(key) && !map.has(key)) map.set(key, { id: row.id, name: row.displayName });
      }
    }
    return map;
  }

  private async decorate(user: AuthUser, inbox: EmailInbox, items: RawSummary[]): Promise<EmailSummary[]> {
    const ours = await this.inboxAddresses();
    const sides = items.map((m) => this.counterpart(m, ours));
    const customers = await this.customersByAddress([...new Set(sides.flat())], user);
    return items.map((m, i) => ({
      id: m.id,
      threadId: m.threadId,
      subject: m.subject,
      from: m.from,
      to: m.to,
      date: m.date,
      snippet: m.snippet,
      outgoing: m.outgoing,
      inbox: { id: inbox.id, name: inbox.name },
      customer: sides[i]!.map((a) => customers.get(a)).find(Boolean) ?? null,
    }));
  }

  // ---- Reading ----

  async messages(user: AuthUser, inboxId: string, query: z.output<typeof inboxMessagesQuerySchema>): Promise<InboxMessages> {
    const inbox = await this.inboxFor(user, inboxId);
    const page = await this.run(inbox, (provider, token) => provider.list(token, inbox.address, { q: query.q, page: query.page, limit: PAGE_SIZE }));
    return { items: await this.decorate(user, inbox, page.items), nextPage: page.nextPage };
  }

  async message(user: AuthUser, inboxId: string, messageId: string): Promise<EmailMessage> {
    const inbox = await this.inboxFor(user, inboxId);
    const full = await this.run(inbox, (provider, token) => provider.get(token, inbox.address, messageId));
    const [summary] = await this.decorate(user, inbox, [full]);
    return { ...summary!, cc: full.cc, html: full.html, text: full.text, webLink: full.webLink };
  }

  /** The customer's own address and their contacts'. */
  private async addresses(customerId: string): Promise<string[]> {
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { email: true, contacts: { select: { email: true } } } });
    return [...new Set([customer.email, ...customer.contacts.map((c) => c.email)].filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()))].slice(0, 10);
  }

  /** Emails with the customer in every inbox the person may use, newest first. */
  async forCustomer(user: AuthUser, customerId: string): Promise<CustomerEmails> {
    const customer = await this.access.visibleCustomer(user, customerId);
    const addresses = await this.addresses(customerId);
    const inboxes = await this.usable(user);
    if (addresses.length === 0 || inboxes.length === 0) return { inboxes: inboxes.map(toInbox), addresses, items: [], failed: [] };
    const results = await Promise.allSettled(
      inboxes.map((inbox) => this.run(inbox, (provider, token) => provider.search(token, inbox.address, addresses, SEARCH_LIMIT))),
    );
    const items: EmailSummary[] = [];
    const failed: Ref[] = [];
    results.forEach((result, i) => {
      const inbox = inboxes[i]!;
      if (result.status === "rejected") {
        this.logger.warn(`Could not search ${inbox.address}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
        failed.push({ id: inbox.id, name: inbox.name });
        return;
      }
      for (const m of result.value) {
        items.push({
          id: m.id,
          threadId: m.threadId,
          subject: m.subject,
          from: m.from,
          to: m.to,
          date: m.date,
          snippet: m.snippet,
          outgoing: m.outgoing,
          inbox: { id: inbox.id, name: inbox.name },
          customer: { id: customer.id, name: customer.displayName },
        });
      }
    });
    items.sort((a, b) => b.date.localeCompare(a.date));
    // Read again: an inbox may have just been marked for reconnection.
    const fresh = await this.usable(user);
    return { inboxes: fresh.map(toInbox), addresses, items: items.slice(0, 50), failed };
  }

  // ---- Sending ----

  /** Sends (or replies) from the inbox, and notes it in the customer's history when the recipient is one. */
  async send(user: AuthUser, inboxId: string, input: z.output<typeof sendEmailSchema>, customerId?: string): Promise<void> {
    if (user.role !== "ADMIN" && !levelAllows(user.access.EMAILS, "EDIT")) throw new ForbiddenException("You do not have access to this.");
    const inbox = await this.inboxFor(user, inboxId);
    let customer: Ref | null = null;
    if (customerId) {
      const found = await this.access.visibleCustomer(user, customerId);
      customer = { id: found.id, name: found.displayName };
    } else {
      customer = (await this.customersByAddress([input.to], user)).get(input.to) ?? null;
    }
    await this.run(inbox, async (provider, token) => {
      const original = input.replyToId ? await provider.get(token, inbox.address, input.replyToId) : null;
      await provider.send(token, inbox.address, {
        from: inbox.address,
        to: input.to,
        cc: input.cc,
        subject: input.subject,
        body: input.body,
        replyTo: original ? { id: original.id, threadId: original.threadId, messageIdHeader: original.messageIdHeader, references: original.references } : undefined,
      });
    });
    if (customer) {
      await this.activity.record({
        customerId: customer.id,
        type: "EMAIL_SENT",
        userId: user.id,
        data: { subject: input.subject, to: input.to, from: inbox.address, inbox: inbox.name, inboxId: inbox.id, reply: Boolean(input.replyToId) },
      });
    }
  }

  // ---- History (background sync) ----

  /** Adds the inbox's new emails with known customers to their history. Returns how many were checked. */
  async syncInbox(inbox: EmailInbox, now = new Date()): Promise<number> {
    const after = inbox.syncedUntil ?? new Date(now.getTime() - BACKFILL_MS);
    const items = await this.run(inbox, (provider, token) => provider.since(token, inbox.address, after, SYNC_BATCH));
    if (items.length === 0) return 0;
    const ours = await this.inboxAddresses();
    const customers = await this.customersByAddress([...new Set(items.flatMap((m) => this.counterpart(m, ours)))], null);
    for (const message of items) {
      const customer = this.counterpart(message, ours).map((a) => customers.get(a)).find(Boolean) ?? null;
      const date = new Date(message.date);
      // The reference is claimed first, so two API instances never add the same email twice.
      let referenceId: string;
      try {
        referenceId = (await this.prisma.emailReference.create({ data: { inboxId: inbox.id, messageId: message.id, customerId: customer?.id ?? null, date }, select: { id: true } })).id;
      } catch (error) {
        if (isUniqueViolation(error)) continue;
        throw error;
      }
      if (!customer) continue;
      const activityId = (message.outgoing ? await this.sentFromCrm(customer.id, inbox.id, message.subject, date) : null) ?? (await this.addToHistory(customer.id, inbox, message, date));
      await this.prisma.emailReference.update({ where: { id: referenceId }, data: { activityId } });
    }
    await this.prisma.emailInbox.update({ where: { id: inbox.id }, data: { syncedUntil: new Date(items[items.length - 1]!.date) } });
    return items.length;
  }

  /** An email sent from the CRM is already in the history (with who sent it). */
  private async sentFromCrm(customerId: string, inboxId: string, subject: string, date: Date): Promise<string | null> {
    const found = await this.prisma.activity.findFirst({
      where: {
        customerId,
        type: "EMAIL_SENT",
        createdAt: { gte: new Date(date.getTime() - SENT_MATCH_MS), lte: new Date(date.getTime() + SENT_MATCH_MS) },
        AND: [{ data: { path: ["inboxId"], equals: inboxId } }, { data: { path: ["subject"], equals: subject } }],
      },
      select: { id: true },
    });
    return found?.id ?? null;
  }

  private async addToHistory(customerId: string, inbox: EmailInbox, message: RawSummary, date: Date): Promise<string> {
    const row = await this.prisma.activity.create({
      data: { workspaceId: currentWorkspaceId(),
        customerId,
        type: message.outgoing ? "EMAIL_SENT" : "EMAIL_RECEIVED",
        createdAt: date,
        data: {
          subject: message.subject,
          ...(message.outgoing ? { to: message.to.map((a) => a.email).join(", "), from: inbox.address } : { from: message.from.email, fromName: message.from.name }),
          inbox: inbox.name,
          inboxId: inbox.id,
          messageId: message.id,
        },
      },
      select: { id: true },
    });
    return row.id;
  }

  /** Every workspace's inboxes, each synced inside its own workspace. */
  async syncAll(): Promise<void> {
    const inboxes = await runUnscoped(() => this.prisma.emailInbox.findMany({ where: { needsReconnect: false, workspace: { isArchived: false } } }));
    for (const inbox of inboxes) {
      try {
        await runInWorkspace(inbox.workspaceId, () => this.syncInbox(inbox));
      } catch (error) {
        this.logger.warn(`Email sync for ${inbox.address} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

interface SignInState {
  u: string;
  w: string;
  p: string;
  e: number;
  name: string | null;
  shared: string | null;
  inbox: string | null;
}

/** The sign-in state's content (checked against its signature by the caller). */
export function readState(state: string | undefined): SignInState {
  const [payload] = (state ?? "").split(".");
  try {
    return JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8")) as SignInState;
  } catch {
    throw new BadRequestException("Invalid sign-in state.");
  }
}

function toInbox(row: EmailInbox): Inbox {
  return { id: row.id, name: row.name, address: row.address, provider: row.provider, needsReconnect: row.needsReconnect };
}

function reconnect(inbox: EmailInbox) {
  return new ConflictException({ statusCode: 409, message: `The inbox ${inbox.address} needs to be connected again by an administrator (Settings → Emails).`, fieldErrors: { inbox: ["reconnect"] } });
}

function bad(field: string, message: string) {
  return new BadRequestException({ statusCode: 400, message, fieldErrors: { [field]: ["invalid"] } });
}
