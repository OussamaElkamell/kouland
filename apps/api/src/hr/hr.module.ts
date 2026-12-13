import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import {
  allowanceInputSchema,
  DOCUMENT_MAX_BYTES,
  documentInputSchema,
  employeeInputSchema,
  employeeListQuerySchema,
  hrSettingsSchema,
  payChangeSchema,
  payDetailsInputSchema,
  PHOTO_MAX_BYTES,
  statusChangeSchema,
  workScheduleInputSchema,
  type BankAccount,
  type EmploymentEvent,
  type HrSettings,
  type PayDetails,
  type WorkSchedule,
  leaveDecisionSchema,
  leaveListQuerySchema,
  leaveRequestInputSchema,
  leaveTypeInputSchema,
  payRunInputSchema,
  payslipInputSchema,
  selfUpdateSchema,
  type EmployeeDetail,
  type EmployeeDocument,
  type EmployeeOptions,
  type EmployeeProfile,
  type EmployeeSummary,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveType,
  type MyHr,
  type Page,
  type PayRunDetail,
  type PayRunSummary,
  type Payslip,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AttendanceController, MyAttendanceController } from "./attendance.controller";
import { AttendanceService } from "./attendance.service";
import { EmployeesService } from "./employees.service";
import { sendFile, type UploadedFileLike } from "./hr-common";
import { HrDashboardController, HrDashboardService } from "./hr-dashboard.service";
import { MyTimesheetController, TimeRulesController, TimesheetsController } from "./timesheets.controller";
import { TimesheetsService } from "./timesheets.service";
import { HrSettingsService } from "./hr-settings.service";
import { LeaveService } from "./leave.service";
import { PayrollService } from "./payroll.service";

/** Employee records and documents (HR access). */
@Controller("hr/employees")
@Crm()
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly leave: LeaveService,
    private readonly payroll: PayrollService,
  ) {}

  @Get()
  @RequireAccess("HR", "VIEW")
  list(@Query(new ZodValidationPipe(employeeListQuerySchema)) query: z.output<typeof employeeListQuerySchema>): Promise<Page<EmployeeSummary>> {
    return this.employees.list(query);
  }

  @Get("options")
  @RequireAccess("HR", "VIEW")
  options(@Query("except") except?: string): Promise<EmployeeOptions> {
    return this.employees.options(except || undefined);
  }

  @Get(":id")
  @RequireAccess("HR", "VIEW")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<EmployeeDetail> {
    return this.employees.get(user, id);
  }

  @Post()
  @RequireAccess("HR", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(employeeInputSchema)) body: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    return this.employees.create(user, body);
  }

  @Put(":id")
  @RequireAccess("HR", "EDIT")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(employeeInputSchema)) body: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    return this.employees.update(user, id, body);
  }

  @Post(":id/status")
  @RequireAccess("HR", "EDIT")
  changeStatus(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(statusChangeSchema)) body: z.output<typeof statusChangeSchema>): Promise<EmployeeDetail> {
    return this.employees.changeStatus(user, id, body);
  }

  @Post(":id/pay")
  @RequireAccess("PAYROLL", "EDIT")
  changePay(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(payChangeSchema)) body: z.output<typeof payChangeSchema>): Promise<EmployeeDetail> {
    return this.employees.changePay(user, id, body);
  }

  @Get(":id/history")
  @RequireAccess("HR", "VIEW")
  history(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<EmploymentEvent[]> {
    return this.employees.history(user, id);
  }

  @Get(":id/pay-details")
  @RequireAccess("PAYROLL", "VIEW")
  payDetails(@Param("id") id: string): Promise<PayDetails> {
    return this.employees.payDetails(id);
  }

  @Put(":id/pay-details")
  @RequireAccess("PAYROLL", "EDIT")
  updatePayDetails(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(payDetailsInputSchema)) body: z.output<typeof payDetailsInputSchema>): Promise<PayDetails> {
    return this.employees.updatePayDetails(user, id, body);
  }

  /** POST, not GET: each look at the full account is recorded and must never be cached or prefetched. */
  @Post(":id/pay-details/bank")
  @HttpCode(200)
  @RequireAccess("PAYROLL", "EDIT")
  revealBank(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res({ passthrough: true }) res: Response): Promise<BankAccount> {
    res.setHeader("Cache-Control", "private, no-store");
    return this.employees.revealBank(user, id);
  }

  @Get(":id/photo")
  @RequireAccess("HR", "VIEW")
  async photo(@Param("id") id: string, @Res() res: Response): Promise<void> {
    sendFile(res, await this.employees.photo(id), false);
  }

  @Put(":id/photo")
  @HttpCode(204)
  @RequireAccess("HR", "EDIT")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 2 } }))
  setPhoto(@CurrentUser() user: AuthUser, @Param("id") id: string, @UploadedFile() file: UploadedFileLike | undefined): Promise<void> {
    return this.employees.setPhoto(user, id, file);
  }

  @Delete(":id/photo")
  @HttpCode(204)
  @RequireAccess("HR", "EDIT")
  removePhoto(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.employees.removePhoto(user, id);
  }

  @Delete(":id")
  @HttpCode(204)
  @RequireAccess("HR", "MANAGE")
  remove(@Param("id") id: string): Promise<void> {
    return this.employees.remove(id);
  }

  @Get(":id/time-off")
  @RequireAccess("HR", "VIEW")
  async timeOff(@Param("id") id: string, @Query("year") year?: string): Promise<{ balances: LeaveBalance[]; requests: LeaveRequest[] }> {
    const y = Number(year) || new Date().getUTCFullYear();
    const [balances, requests] = await Promise.all([this.leave.balances(id, y), this.leave.forEmployee(id)]);
    return { balances, requests };
  }

  @Put(":id/allowances")
  @HttpCode(204)
  @RequireAccess("HR", "EDIT")
  setAllowance(@Param("id") id: string, @Body(new ZodValidationPipe(allowanceInputSchema)) body: z.output<typeof allowanceInputSchema>): Promise<void> {
    return this.employees.setAllowance(id, body);
  }

  @Get(":id/payslips")
  @RequireAccess("PAYROLL", "VIEW")
  payslips(@Param("id") id: string): Promise<Payslip[]> {
    return this.payroll.forEmployee(id, false);
  }

  @Post(":id/documents")
  @RequireAccess("HR", "EDIT")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 5 } }))
  addDocument(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(documentInputSchema)) body: z.output<typeof documentInputSchema>,
    @UploadedFile() file: UploadedFileLike | undefined,
  ): Promise<EmployeeDocument> {
    return this.employees.addDocument(user, id, body, file);
  }

  @Get(":id/documents/:documentId")
  @RequireAccess("HR", "VIEW")
  async document(@Param("id") id: string, @Param("documentId") documentId: string, @Query("download") download: string | undefined, @Res() res: Response): Promise<void> {
    sendFile(res, await this.employees.documentFile(id, documentId), Boolean(download));
  }

  @Delete(":id/documents/:documentId")
  @HttpCode(204)
  @RequireAccess("HR", "EDIT")
  removeDocument(@Param("id") id: string, @Param("documentId") documentId: string): Promise<void> {
    return this.employees.removeDocument(id, documentId);
  }
}

/** Time off: types (HR), every request (HR), decisions (the manager or HR), cancelling. */
@Controller("hr/leave")
@Crm()
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get("types")
  @RequireAccess("HR", "VIEW")
  types(@Query("all") all?: string): Promise<LeaveType[]> {
    return this.leave.types(Boolean(all));
  }

  @Post("types")
  @RequireAccess("HR", "EDIT")
  createType(@Body(new ZodValidationPipe(leaveTypeInputSchema)) body: z.output<typeof leaveTypeInputSchema>): Promise<LeaveType> {
    return this.leave.saveType(null, body);
  }

  @Put("types/:id")
  @RequireAccess("HR", "EDIT")
  updateType(@Param("id") id: string, @Body(new ZodValidationPipe(leaveTypeInputSchema)) body: z.output<typeof leaveTypeInputSchema>): Promise<LeaveType> {
    return this.leave.saveType(id, body);
  }

  @Get()
  @RequireAccess("HR", "VIEW")
  list(@Query(new ZodValidationPipe(leaveListQuerySchema)) query: z.output<typeof leaveListQuerySchema>): Promise<Page<LeaveRequest>> {
    return this.leave.list(query);
  }

  /** HR enters time off for an employee. */
  @Post()
  @RequireAccess("HR", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(leaveRequestInputSchema)) body: z.output<typeof leaveRequestInputSchema>): Promise<LeaveRequest> {
    return this.leave.create(user, body, false);
  }

  /** Open to every signed-in person: the service checks they manage the employee or have HR edit. */
  @Post(":id/decision")
  decide(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(leaveDecisionSchema)) body: z.output<typeof leaveDecisionSchema>): Promise<LeaveRequest> {
    return this.leave.decide(user, id, body);
  }

  @Post(":id/cancel")
  cancel(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<LeaveRequest> {
    return this.leave.cancel(user, id);
  }
}

/** Payroll records (Payroll access; finalizing needs Manage); a payslip is also readable by its employee once its run is finalized. */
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
  get(@Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.get(id);
  }

  @Post("pay-runs")
  @RequireAccess("PAYROLL", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(payRunInputSchema)) body: z.output<typeof payRunInputSchema>): Promise<PayRunDetail> {
    return this.payroll.create(user, body);
  }

  @Post("pay-runs/:id/finalize")
  @RequireAccess("PAYROLL", "MANAGE")
  finalize(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<PayRunDetail> {
    return this.payroll.finalize(user, id);
  }

  @Delete("pay-runs/:id")
  @HttpCode(204)
  @RequireAccess("PAYROLL", "MANAGE")
  remove(@Param("id") id: string): Promise<void> {
    return this.payroll.remove(id);
  }

  @Get("pay-runs/:id/export")
  @RequireAccess("PAYROLL", "VIEW")
  async export(@Param("id") id: string, @Res() res: Response): Promise<void> {
    const file = await this.payroll.exportCsv(id);
    sendFile(res, { fileName: file.fileName, mimeType: "text/csv; charset=utf-8", data: Buffer.from(file.csv, "utf8") }, true);
  }

  @Get("payslips/:id")
  payslip(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<Payslip> {
    return this.payroll.payslip(user, id);
  }

  @Put("payslips/:id")
  @RequireAccess("PAYROLL", "EDIT")
  updatePayslip(@Param("id") id: string, @Body(new ZodValidationPipe(payslipInputSchema)) body: z.output<typeof payslipInputSchema>): Promise<Payslip> {
    return this.payroll.updatePayslip(id, body);
  }
}

/** My HR: the signed-in person's own record, time off and payslips, and their team's requests. */
@Controller("hr/me")
@Crm()
export class MyHrController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly leave: LeaveService,
    private readonly payroll: PayrollService,
  ) {}

  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<MyHr> {
    const employee = await this.employees.mine(user);
    const [teamRequests, leaveTypes] = await Promise.all([this.leave.waitingFor(user), this.leave.types()]);
    if (!employee) return { employee: null, balances: [], requests: [], payslips: [], teamRequests, team: [], leaveTypes };
    const [balances, requests, payslips, team] = await Promise.all([
      this.leave.balances(employee.id),
      this.leave.forEmployee(employee.id),
      this.payroll.forEmployee(employee.id, true),
      this.employees.team(user),
    ]);
    return { employee, balances, requests, payslips, teamRequests, team, leaveTypes };
  }

  @Get("photo")
  async photo(@CurrentUser() user: AuthUser, @Res() res: Response): Promise<void> {
    sendFile(res, await this.employees.photoFor(user, null), false);
  }

  /** A team member's photo, for their manager or department head. */
  @Get("team/:id/photo")
  async teamPhoto(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    sendFile(res, await this.employees.photoFor(user, id), false);
  }

  @Patch()
  update(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(selfUpdateSchema)) body: z.output<typeof selfUpdateSchema>): Promise<EmployeeProfile> {
    return this.employees.updateMine(user, body);
  }

  @Post("time-off")
  requestTimeOff(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(leaveRequestInputSchema)) body: z.output<typeof leaveRequestInputSchema>): Promise<LeaveRequest> {
    return this.leave.create(user, { ...body, employeeId: undefined }, true);
  }
}

/** HR settings (employee numbers) and work schedules. */
@Controller("hr")
@Crm()
export class HrSettingsController {
  constructor(private readonly settings: HrSettingsService) {}

  @Get("settings")
  @RequireAccess("HR", "VIEW")
  get(): Promise<HrSettings> {
    return this.settings.get();
  }

  @Put("settings")
  @RequireAccess("HR", "EDIT")
  update(@Body(new ZodValidationPipe(hrSettingsSchema)) body: HrSettings): Promise<HrSettings> {
    return this.settings.update(body);
  }

  @Get("schedules")
  @RequireAccess("HR", "VIEW")
  schedules(@Query("all") all?: string): Promise<WorkSchedule[]> {
    return this.settings.schedules(Boolean(all));
  }

  @Post("schedules")
  @RequireAccess("HR", "EDIT")
  createSchedule(@Body(new ZodValidationPipe(workScheduleInputSchema)) body: z.output<typeof workScheduleInputSchema>): Promise<WorkSchedule> {
    return this.settings.saveSchedule(null, body);
  }

  @Put("schedules/:id")
  @RequireAccess("HR", "EDIT")
  updateSchedule(@Param("id") id: string, @Body(new ZodValidationPipe(workScheduleInputSchema)) body: z.output<typeof workScheduleInputSchema>): Promise<WorkSchedule> {
    return this.settings.saveSchedule(id, body);
  }

  @Delete("schedules/:id")
  @HttpCode(204)
  @RequireAccess("HR", "MANAGE")
  removeSchedule(@Param("id") id: string): Promise<void> {
    return this.settings.removeSchedule(id);
  }
}

@Module({
  controllers: [HrDashboardController, MyAttendanceController, MyTimesheetController, AttendanceController, TimesheetsController, TimeRulesController, EmployeesController, LeaveController, PayrollController, MyHrController, HrSettingsController],
  providers: [EmployeesService, LeaveService, PayrollService, HrSettingsService, AttendanceService, HrDashboardService, TimesheetsService],
})
export class HrModule {}
