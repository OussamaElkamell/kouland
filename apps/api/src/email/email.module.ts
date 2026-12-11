import { Body, Controller, Delete, Get, HttpCode, Injectable, Logger, Module, Param, Patch, Post, Query, Res, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import type { Response } from "express";
import {
  connectInboxQuerySchema,
  inboxMessagesQuerySchema,
  sendCustomerEmailSchema,
  sendEmailSchema,
  updateInboxSchema,
  type CustomerEmails,
  type EmailMessage,
  type EmailSettings,
  type InboxMessages,
  type MyInboxes,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { AdminOnly, Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { appUrl } from "../common/urls";
import { CustomersModule } from "../customers/customers.module";
import { EmailService, readState } from "./email.service";
import { SessionService } from "../auth/session.service";
import { enterWorkspace } from "../workspace/context";

/** Settings → Emails: administrators connect the shared inboxes and choose who uses them. */
@Controller("email")
@Crm()
@AdminOnly()
export class EmailSettingsController {
  private readonly logger = new Logger(EmailSettingsController.name);

  constructor(
    private readonly email: EmailService,
    private readonly sessions: SessionService,
  ) {}

  @Get("settings")
  settings(): Promise<EmailSettings> {
    return this.email.settings();
  }

  @Patch("inboxes/:id")
  @HttpCode(204)
  update(@Param("id") id: string, @Body(new ZodValidationPipe(updateInboxSchema)) body: z.output<typeof updateInboxSchema>): Promise<void> {
    return this.email.updateInbox(id, body);
  }

  @Delete("inboxes/:id")
  @HttpCode(204)
  remove(@Param("id") id: string): Promise<void> {
    return this.email.removeInbox(id);
  }

  /** Sends the browser to Google's or Microsoft's sign-in for the inbox. Opened by the browser, not fetched. */
  @Get("connect/:provider")
  connect(@CurrentUser() user: AuthUser, @Param("provider") provider: string, @Query() query: Record<string, string>, @Res() res: Response): void {
    try {
      const parsed = connectInboxQuerySchema.parse(query);
      res.redirect(this.email.startUrl(user, provider, parsed));
    } catch (error) {
      res.redirect(`${appUrl()}/admin/settings/emails?inbox=error&reason=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 200) : "error")}`);
    }
  }

  /** Where the provider sends the browser back; then back to Settings → Emails. */
  @Get("oauth/:provider/callback")
  async callback(
    @CurrentUser() user: AuthUser,
    @Param("provider") provider: string,
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Query("error") denied: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // The provider's return address cannot carry the workspace: it is in the signed state (checked by finish()).
    const wanted = readState(state).w;
    const back = `${appUrl()}/admin/settings/emails?ws=${encodeURIComponent(wanted ?? "")}&`;
    if (denied) return res.redirect(`${back}inbox=denied`);
    try {
      const member = wanted === user.workspaceId ? user : await this.sessions.inWorkspace(user, wanted);
      if (!member || member.role !== "ADMIN") throw new Error("You are no longer an administrator of this workspace.");
      enterWorkspace(member.workspaceId);
      await this.email.finish(member, provider, code, state);
      res.redirect(`${back}inbox=connected`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "error";
      this.logger.warn(`Inbox connection by ${user.email} failed: ${reason}`);
      res.redirect(`${back}inbox=error&reason=${encodeURIComponent(reason.slice(0, 200))}`);
    }
  }
}

/** The Emails page: the inboxes the person may use, their emails, sending from them. */
@Controller("email/inboxes")
@Crm()
export class InboxesController {
  constructor(private readonly email: EmailService) {}

  @Get()
  @RequireAccess("EMAILS", "VIEW")
  mine(@CurrentUser() user: AuthUser): Promise<MyInboxes> {
    return this.email.myInboxes(user);
  }

  @Get(":id/messages")
  @RequireAccess("EMAILS", "VIEW")
  messages(@CurrentUser() user: AuthUser, @Param("id") id: string, @Query(new ZodValidationPipe(inboxMessagesQuerySchema)) query: z.output<typeof inboxMessagesQuerySchema>): Promise<InboxMessages> {
    return this.email.messages(user, id, query);
  }

  @Get(":id/messages/:messageId")
  @RequireAccess("EMAILS", "VIEW")
  message(@CurrentUser() user: AuthUser, @Param("id") id: string, @Param("messageId") messageId: string): Promise<EmailMessage> {
    return this.email.message(user, id, messageId);
  }

  @Post(":id/messages")
  @HttpCode(204)
  @RequireAccess("EMAILS", "EDIT")
  send(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(sendEmailSchema)) body: z.output<typeof sendEmailSchema>): Promise<void> {
    return this.email.send(user, id, body);
  }
}

/** Emails with one customer, from every inbox the person may use. */
@Controller("customers/:id/emails")
@Crm()
export class CustomerEmailsController {
  constructor(private readonly email: EmailService) {}

  @Get()
  @RequireAccess("EMAILS", "VIEW")
  list(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<CustomerEmails> {
    return this.email.forCustomer(user, id);
  }

  @Post()
  @HttpCode(204)
  @RequireAccess("EMAILS", "EDIT")
  send(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(sendCustomerEmailSchema)) body: z.output<typeof sendCustomerEmailSchema>): Promise<void> {
    const { inboxId, ...input } = body;
    return this.email.send(user, inboxId, input, id);
  }
}

const EVERY_MS = 2 * 60_000;

/** Every 2 minutes, adds new emails with known customers to their history. `EMAIL_SYNC=off` turns it off. */
@Injectable()
export class EmailSyncWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EmailSyncWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly email: EmailService) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === "test" || process.env.EMAIL_SYNC === "off") return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.email.syncAll();
    } catch (error) {
      this.logger.error(String(error));
    } finally {
      this.running = false;
    }
  }
}

@Module({
  imports: [CustomersModule],
  controllers: [EmailSettingsController, InboxesController, CustomerEmailsController],
  providers: [EmailService, EmailSyncWorker],
})
export class EmailModule {}
