import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import {
  breakPolicyInputSchema,
  overtimeRuleInputSchema,
  timesheetActionSchema,
  timesheetListQuerySchema,
  timesheetQuerySchema,
  timesheetReopenSchema,
  type BreakPolicy,
  type OvertimeRule,
  type Timesheet,
  type TimesheetList,
  type TimesheetPeriod,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { TimesheetsService } from "./timesheets.service";

/**
 * Timesheets of everyone (Attendance access) or of the person's team (managers and department heads): the service
 * decides which, so these routes carry no RequireAccess rule except reopening (Attendance edit, checked there too).
 */
@Controller("hr/timesheets")
@Crm()
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(timesheetListQuerySchema)) query: z.output<typeof timesheetListQuerySchema>): Promise<TimesheetList> {
    return this.timesheets.list(user, query);
  }

  @Get(":employeeId")
  get(@CurrentUser() user: AuthUser, @Param("employeeId") employeeId: string, @Query(new ZodValidationPipe(timesheetQuerySchema)) query: z.output<typeof timesheetQuerySchema>): Promise<Timesheet> {
    return this.timesheets.get(user, employeeId, query.period);
  }

  @Post(":employeeId/approve")
  approve(@CurrentUser() user: AuthUser, @Param("employeeId") employeeId: string, @Body(new ZodValidationPipe(timesheetActionSchema)) body: z.output<typeof timesheetActionSchema>): Promise<Timesheet> {
    return this.timesheets.approve(user, employeeId, body.period);
  }

  @Post(":employeeId/reopen")
  @RequireAccess("ATTENDANCE", "EDIT")
  reopen(@CurrentUser() user: AuthUser, @Param("employeeId") employeeId: string, @Body(new ZodValidationPipe(timesheetReopenSchema)) body: z.output<typeof timesheetReopenSchema>): Promise<Timesheet> {
    return this.timesheets.reopen(user, employeeId, body.period, body.reason);
  }
}

/** The signed-in employee's own timesheet. */
@Controller("hr/me/timesheet")
@Crm()
export class MyTimesheetController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(timesheetQuerySchema)) query: z.output<typeof timesheetQuerySchema>): Promise<Timesheet & { periods: TimesheetPeriod[] }> {
    return this.timesheets.mine(user, query.period);
  }

  @Post("submit")
  submit(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(timesheetActionSchema)) body: z.output<typeof timesheetActionSchema>): Promise<Timesheet> {
    return this.timesheets.submit(user, body.period);
  }
}

/** Break policies and overtime rules: read with Attendance view, changed with Attendance edit. */
@Controller("hr")
@Crm()
export class TimeRulesController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get("break-policies")
  @RequireAccess("ATTENDANCE", "VIEW")
  policies(): Promise<BreakPolicy[]> {
    return this.timesheets.policies();
  }

  @Post("break-policies")
  @RequireAccess("ATTENDANCE", "EDIT")
  createPolicy(@Body(new ZodValidationPipe(breakPolicyInputSchema)) body: z.output<typeof breakPolicyInputSchema>): Promise<BreakPolicy> {
    return this.timesheets.savePolicy(null, body);
  }

  @Put("break-policies/:id")
  @RequireAccess("ATTENDANCE", "EDIT")
  updatePolicy(@Param("id") id: string, @Body(new ZodValidationPipe(breakPolicyInputSchema)) body: z.output<typeof breakPolicyInputSchema>): Promise<BreakPolicy> {
    return this.timesheets.savePolicy(id, body);
  }

  @Delete("break-policies/:id")
  @HttpCode(204)
  @RequireAccess("ATTENDANCE", "MANAGE")
  removePolicy(@Param("id") id: string): Promise<void> {
    return this.timesheets.removePolicy(id);
  }

  @Get("overtime-rules")
  @RequireAccess("ATTENDANCE", "VIEW")
  rules(): Promise<OvertimeRule[]> {
    return this.timesheets.overtimeRules();
  }

  @Post("overtime-rules")
  @RequireAccess("ATTENDANCE", "EDIT")
  createRule(@Body(new ZodValidationPipe(overtimeRuleInputSchema)) body: z.output<typeof overtimeRuleInputSchema>): Promise<OvertimeRule> {
    return this.timesheets.saveRule(null, body);
  }

  @Put("overtime-rules/:id")
  @RequireAccess("ATTENDANCE", "EDIT")
  updateRule(@Param("id") id: string, @Body(new ZodValidationPipe(overtimeRuleInputSchema)) body: z.output<typeof overtimeRuleInputSchema>): Promise<OvertimeRule> {
    return this.timesheets.saveRule(id, body);
  }

  @Delete("overtime-rules/:id")
  @HttpCode(204)
  @RequireAccess("ATTENDANCE", "MANAGE")
  removeRule(@Param("id") id: string): Promise<void> {
    return this.timesheets.removeRule(id);
  }
}
