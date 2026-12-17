import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  correctionRunInputSchema,
  employeePayItemInputSchema,
  payItemTypeInputSchema,
  payRunInputSchema,
  payRunReturnSchema,
  payslipInputSchema,
  taxRuleInputSchema,
  type EmployeePayItem,
  type PayItemType,
  type PayRunDetail,
  type PayRunSummary,
  type Payslip,
  type PayslipDetail,
  type TaxRule,
  type Ytd,
} from "@kouland/contracts";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { notFound } from "../common/prisma-errors";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { EmployeesService } from "./employees.service";
import { sendFile } from "./hr-common";
import { PayItemsService } from "./pay-items.service";
import { PayrollService } from "./payroll.service";

const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).default(() => new Date().getUTCFullYear()) });

/**
 * Pay runs. Payroll edit creates, recalculates and adjusts drafts and makes correction runs; Payroll manage approves
 * (someone other than the preparer, administrators excepted), finalizes and deletes drafts. A payslip is also readable by
 * its employee once its run is finalized.
 */
@Controller("hr")
@Crm()
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get("pay-runs")
  @RequireAccess("PAYROLL", "VIEW")
  list(): Promise<PayRunSummary[]> {
    return this.payroll.list();
  }

  @Get("pay-runs/:id")
  @RequireAccess("PAYROLL", "VIEW")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.get(user, id);
  }

  @Post("pay-runs")
  @RequireAccess("PAYROLL", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(payRunInputSchema)) body: z.output<typeof payRunInputSchema>): Promise<PayRunDetail> {
    return this.payroll.create(user, body);
  }

  @Post("pay-runs/:id/recalculate")
  @RequireAccess("PAYROLL", "EDIT")
  recalculate(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.recalculate(user, id);
  }

  @Post("pay-runs/:id/approve")
  @RequireAccess("PAYROLL", "MANAGE")
  approve(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.approve(user, id);
  }

  @Post("pay-runs/:id/return")
  @RequireAccess("PAYROLL", "EDIT")
  returnToDraft(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(payRunReturnSchema)) body: z.output<typeof payRunReturnSchema>): Promise<PayRunDetail> {
    return this.payroll.returnToDraft(user, id, body.reason);
  }

  @Post("pay-runs/:id/finalize")
  @RequireAccess("PAYROLL", "MANAGE")
  finalize(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.finalize(user, id);
  }

  @Post("pay-runs/:id/corrections")
  @RequireAccess("PAYROLL", "EDIT")
  correct(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(correctionRunInputSchema)) body: z.output<typeof correctionRunInputSchema>): Promise<PayRunDetail> {
    return this.payroll.createCorrection(user, id, body);
  }

  @Delete("pay-runs/:id")
  @HttpCode(204)
  @RequireAccess("PAYROLL", "MANAGE")
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.payroll.remove(user, id);
  }

  @Get("pay-runs/:id/export")
  @RequireAccess("PAYROLL", "VIEW")
  async export(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const file = await this.payroll.exportCsv(user, id);
    sendFile(res, { fileName: file.fileName, mimeType: "text/csv; charset=utf-8", data: Buffer.from(file.csv, "utf8") }, true);
  }

  @Get("payslips/:id")
  payslip(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayslipDetail> {
    return this.payroll.payslip(user, id);
  }

  @Put("payslips/:id")
  @RequireAccess("PAYROLL", "EDIT")
  updatePayslip(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(payslipInputSchema)) body: z.output<typeof payslipInputSchema>): Promise<Payslip> {
    return this.payroll.updatePayslip(user, id, body);
  }

  @Get("employees/:id/ytd")
  @RequireAccess("PAYROLL", "VIEW")
  ytd(@Param("id") id: string, @Query(new ZodValidationPipe(yearQuery)) query: z.output<typeof yearQuery>): Promise<Ytd> {
    return this.payroll.ytd(id, query.year);
  }
}

/** Earning and deduction types, recurring items per employee (Payroll edit) and tax rules (Payroll manage changes them). */
@Controller("hr")
@Crm()
export class PayItemsController {
  constructor(private readonly items: PayItemsService) {}

  @Get("pay-item-types")
  @RequireAccess("PAYROLL", "VIEW")
  types(): Promise<PayItemType[]> {
    return this.items.types();
  }

  @Post("pay-item-types")
  @RequireAccess("PAYROLL", "EDIT")
  createType(@Body(new ZodValidationPipe(payItemTypeInputSchema)) body: z.output<typeof payItemTypeInputSchema>): Promise<PayItemType> {
    return this.items.createType(body);
  }

  @Put("pay-item-types/:id")
  @RequireAccess("PAYROLL", "EDIT")
  updateType(@Param("id") id: string, @Body(new ZodValidationPipe(payItemTypeInputSchema)) body: z.output<typeof payItemTypeInputSchema>): Promise<PayItemType> {
    return this.items.updateType(id, body);
  }

  @Delete("pay-item-types/:id")
  @HttpCode(204)
  @RequireAccess("PAYROLL", "MANAGE")
  removeType(@Param("id") id: string): Promise<void> {
    return this.items.removeType(id);
  }

  @Get("employees/:id/pay-items")
  @RequireAccess("PAYROLL", "VIEW")
  employeeItems(@Param("id") id: string): Promise<EmployeePayItem[]> {
    return this.items.items(id);
  }

  @Post("employees/:id/pay-items")
  @RequireAccess("PAYROLL", "EDIT")
  createItem(@Param("id") id: string, @Body(new ZodValidationPipe(employeePayItemInputSchema)) body: z.output<typeof employeePayItemInputSchema>): Promise<EmployeePayItem> {
    return this.items.createItem(id, body);
  }

  @Put("pay-items/:id")
  @RequireAccess("PAYROLL", "EDIT")
  updateItem(@Param("id") id: string, @Body(new ZodValidationPipe(employeePayItemInputSchema)) body: z.output<typeof employeePayItemInputSchema>): Promise<EmployeePayItem> {
    return this.items.updateItem(id, body);
  }

  @Delete("pay-items/:id")
  @HttpCode(204)
  @RequireAccess("PAYROLL", "EDIT")
  removeItem(@Param("id") id: string): Promise<void> {
    return this.items.removeItem(id);
  }

  @Get("tax-rules")
  @RequireAccess("PAYROLL", "VIEW")
  taxRules(): Promise<TaxRule[]> {
    return this.items.taxRules();
  }

  @Post("tax-rules")
  @RequireAccess("PAYROLL", "MANAGE")
  createTaxRule(@Body(new ZodValidationPipe(taxRuleInputSchema)) body: z.output<typeof taxRuleInputSchema>): Promise<TaxRule> {
    return this.items.createTaxRule(body);
  }

  @Put("tax-rules/:id")
  @RequireAccess("PAYROLL", "MANAGE")
  updateTaxRule(@Param("id") id: string, @Body(new ZodValidationPipe(taxRuleInputSchema)) body: z.output<typeof taxRuleInputSchema>): Promise<TaxRule> {
    return this.items.updateTaxRule(id, body);
  }

  @Delete("tax-rules/:id")
  @HttpCode(204)
  @RequireAccess("PAYROLL", "MANAGE")
  removeTaxRule(@Param("id") id: string): Promise<void> {
    return this.items.removeTaxRule(id);
  }
}

/** My HR: the signed-in employee's own year to date. */
@Controller("hr/me")
@Crm()
export class MyPayController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly payroll: PayrollService,
  ) {}

  @Get("ytd")
  async ytd(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(yearQuery)) query: z.output<typeof yearQuery>): Promise<Ytd> {
    const employee = await this.employees.mine(user);
    if (!employee) throw notFound("Employee");
    return this.payroll.ytd(employee.id, query.year);
  }
}
