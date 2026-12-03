import { Body, Controller, Delete, Get, Headers, HttpCode, Module, Param, Patch, Post, Query, Req, type RawBodyRequest } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import {
  createPaymentSchema,
  markPaidSchema,
  paymentListQuerySchema,
  sendPaymentSchema,
  updatePaymentSchema,
  type MyPayment,
  type Page,
  type Payment,
  type PaymentSetup,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { CustomersModule } from "../customers/customers.module";
import { MailModule } from "../mail/mail.module";
import { PaymentsService } from "./payments.service";

/** Public: Square's events. Authenticated by the signature (x-square-hmacsha256-signature), not a CRM session. */
@Controller("webhooks/square")
@SkipThrottle()
export class SquareWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>, @Headers("x-square-hmacsha256-signature") signature?: string): Promise<{ received: true }> {
    await this.payments.squareWebhook(req.rawBody, signature);
    return { received: true };
  }
}

@Controller("payments")
@Crm()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get("setup")
  @RequireAccess("PAYMENTS", "VIEW")
  setup(): PaymentSetup {
    return this.payments.setup();
  }

  @Get()
  @RequireAccess("PAYMENTS", "VIEW")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(paymentListQuerySchema)) query: z.output<typeof paymentListQuerySchema>): Promise<Page<Payment>> {
    return this.payments.list(user, query);
  }

  /** The signed-in person's own payments (My HR): only needs their account to be linked to an employee. */
  @Get("mine")
  mine(@CurrentUser() user: AuthUser): Promise<MyPayment[]> {
    return this.payments.mine(user);
  }

  @Get(":id")
  @RequireAccess("PAYMENTS", "VIEW")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<Payment> {
    return this.payments.get(user, id);
  }

  @Post()
  @RequireAccess("PAYMENTS", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createPaymentSchema)) body: z.output<typeof createPaymentSchema>): Promise<Payment> {
    return this.payments.create(user, body);
  }

  @Patch(":id")
  @RequireAccess("PAYMENTS", "EDIT")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(updatePaymentSchema)) body: z.output<typeof updatePaymentSchema>): Promise<Payment> {
    return this.payments.update(user, id, body);
  }

  @Post(":id/paid")
  @RequireAccess("PAYMENTS", "EDIT")
  markPaid(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(markPaidSchema)) body: z.output<typeof markPaidSchema>): Promise<Payment> {
    return this.payments.markPaid(user, id, body);
  }

  @Post(":id/cancel")
  @RequireAccess("PAYMENTS", "EDIT")
  cancel(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<Payment> {
    return this.payments.cancel(user, id);
  }

  @Post(":id/send")
  @RequireAccess("PAYMENTS", "EDIT")
  send(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(sendPaymentSchema)) body: z.output<typeof sendPaymentSchema>): Promise<Payment> {
    return this.payments.send(user, id, body);
  }

  @Post(":id/refresh")
  @RequireAccess("PAYMENTS", "VIEW")
  refresh(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<Payment> {
    return this.payments.refresh(user, id);
  }

  @Delete(":id")
  @HttpCode(204)
  @RequireAccess("PAYMENTS", "MANAGE")
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.payments.remove(user, id);
  }
}

@Module({
  imports: [CustomersModule, MailModule],
  controllers: [SquareWebhookController, PaymentsController],
  providers: [PaymentsService],
})
export class PaymentsModule {}
