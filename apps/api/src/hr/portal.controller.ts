import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import {
  announcementInputSchema,
  myDaysQuerySchema,
  paystubQuerySchema,
  RECEIPT_MAX_BYTES,
  reimbursementDecisionSchema,
  reimbursementInputSchema,
  reimbursementListQuerySchema,
  type Announcement,
  type AttendanceDay,
  type Reimbursement,
  type SalaryChange,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AnnouncementsService } from "./announcements.service";
import { AttendanceService } from "./attendance.service";
import { EmployeesService } from "./employees.service";
import { sendFile, type UploadedFileLike } from "./hr-common";
import { PaystubsService } from "./paystubs.service";
import { ReimbursementsService } from "./reimbursements.service";

/** The employee portal (My HR): only ever the signed-in person's own record. */
@Controller("hr/me")
@Crm()
export class MyPortalController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly attendance: AttendanceService,
    private readonly reimbursements: ReimbursementsService,
    private readonly announcements: AnnouncementsService,
  ) {}

  @Get("salary-history")
  salaryHistory(@CurrentUser() user: AuthUser): Promise<SalaryChange[]> {
    return this.employees.salaryHistory(user);
  }

  @Get("attendance/days")
  days(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(myDaysQuerySchema)) query: z.output<typeof myDaysQuerySchema>): Promise<AttendanceDay[]> {
    return this.attendance.myDays(user, query.from, query.to);
  }

  @Get("announcements")
  news(@CurrentUser() user: AuthUser): Promise<Announcement[]> {
    return this.announcements.mine(user);
  }

  @Get("reimbursements")
  mine(@CurrentUser() user: AuthUser): Promise<Reimbursement[]> {
    return this.reimbursements.mine(user);
  }

  @Post("reimbursements")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: RECEIPT_MAX_BYTES, files: 1, fields: 5 } }))
  ask(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(reimbursementInputSchema)) body: z.output<typeof reimbursementInputSchema>, @UploadedFile() file: UploadedFileLike | undefined): Promise<Reimbursement> {
    return this.reimbursements.create(user, body, file);
  }

  @Post("reimbursements/:id/cancel")
  @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.reimbursements.cancel(user, id);
  }
}

/** Paystub PDFs, reimbursement decisions (Payroll) and announcements (HR). */
@Controller("hr")
@Crm()
export class PortalAdminController {
  constructor(
    private readonly paystubs: PaystubsService,
    private readonly reimbursements: ReimbursementsService,
    private readonly announcements: AnnouncementsService,
  ) {}

  /** Open to every signed-in person: the service checks it is theirs or they have Payroll access. */
  @Get("payslips/:id/pdf")
  async pdf(@CurrentUser() user: AuthUser, @Param("id") id: string, @Query(new ZodValidationPipe(paystubQuerySchema)) query: z.output<typeof paystubQuerySchema>, @Res() res: Response): Promise<void> {
    sendFile(res, await this.paystubs.file(user, id, query.size), Boolean(query.download));
  }

  @Get("reimbursements")
  @RequireAccess("PAYROLL", "VIEW")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(reimbursementListQuerySchema)) query: z.output<typeof reimbursementListQuerySchema>): Promise<Reimbursement[]> {
    return this.reimbursements.list(user, query);
  }

  @Post("reimbursements/:id/decision")
  @HttpCode(200)
  @RequireAccess("PAYROLL", "EDIT")
  decide(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(reimbursementDecisionSchema)) body: z.output<typeof reimbursementDecisionSchema>): Promise<Reimbursement> {
    return this.reimbursements.decide(user, id, body);
  }

  /** Open to every signed-in person: the service checks it is theirs or they have Payroll access. */
  @Get("reimbursements/:id/receipt")
  async receipt(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    sendFile(res, await this.reimbursements.receipt(user, id), false);
  }

  @Get("announcements")
  @RequireAccess("HR", "VIEW")
  news(): Promise<Announcement[]> {
    return this.announcements.list();
  }

  @Post("announcements")
  @RequireAccess("HR", "EDIT")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(announcementInputSchema)) body: z.output<typeof announcementInputSchema>): Promise<Announcement> {
    return this.announcements.create(user, body);
  }

  @Put("announcements/:id")
  @RequireAccess("HR", "EDIT")
  update(@Param("id") id: string, @Body(new ZodValidationPipe(announcementInputSchema)) body: z.output<typeof announcementInputSchema>): Promise<Announcement> {
    return this.announcements.update(id, body);
  }

  @Delete("announcements/:id")
  @HttpCode(204)
  @RequireAccess("HR", "EDIT")
  remove(@Param("id") id: string): Promise<void> {
    return this.announcements.remove(id);
  }
}
