import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import {
  ATTENDANCE_PHOTO_MAX_BYTES,
  attendanceDaysQuerySchema,
  correctionDecisionSchema,
  correctionInputSchema,
  correctionListQuerySchema,
  correctionRecordSchema,
  privacyAcceptSchema,
  punchInputSchema,
  workLocationInputSchema,
  type AttendanceBoard,
  type AttendanceCorrection,
  type AttendanceDay,
  type MyAttendance,
  type WorkLocation,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AttendanceService } from "./attendance.service";
import { sendFile, type UploadedFileLike } from "./hr-common";

/** The signed-in employee's own time clock. */
@Controller("hr/me/attendance")
@Crm()
export class MyAttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  mine(@CurrentUser() user: AuthUser): Promise<MyAttendance> {
    return this.attendance.mine(user);
  }

  @Post()
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: ATTENDANCE_PHOTO_MAX_BYTES, files: 1, fields: 5 } }))
  punch(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(punchInputSchema)) body: z.output<typeof punchInputSchema>,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Req() req: Request,
  ): Promise<MyAttendance> {
    return this.attendance.punch(user, body, file, { ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null });
  }

  @Post("privacy-notice")
  @HttpCode(200)
  acceptNotice(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(privacyAcceptSchema)) body: z.output<typeof privacyAcceptSchema>): Promise<MyAttendance> {
    return this.attendance.acceptNotice(user, body.version);
  }

  @Post("corrections")
  request(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(correctionInputSchema)) body: z.output<typeof correctionInputSchema>): Promise<AttendanceCorrection> {
    return this.attendance.request(user, body);
  }

  @Post("corrections/:id/cancel")
  @HttpCode(204)
  cancel(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.attendance.cancel(user, id);
  }
}

/**
 * Attendance of everyone (Attendance access) or of the person's own team (managers and department heads): the
 * service decides which, so these routes carry no RequireAccess rule. Work locations need Attendance access.
 */
@Controller("hr/attendance")
@Crm()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get("board")
  board(@CurrentUser() user: AuthUser): Promise<AttendanceBoard> {
    return this.attendance.board(user);
  }

  @Get("days")
  days(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(attendanceDaysQuerySchema)) query: z.output<typeof attendanceDaysQuerySchema>): Promise<AttendanceDay[]> {
    return this.attendance.days(user, query);
  }

  @Get("events/:id/photo")
  async photo(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    sendFile(res, await this.attendance.photo(user, id), false);
  }

  @Get("corrections")
  corrections(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(correctionListQuerySchema)) query: z.output<typeof correctionListQuerySchema>,
  ): Promise<AttendanceCorrection[]> {
    return this.attendance.corrections(user, query.view);
  }

  @Post("corrections")
  record(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(correctionRecordSchema)) body: z.output<typeof correctionRecordSchema>): Promise<AttendanceCorrection> {
    const { employeeId, ...input } = body;
    return this.attendance.record(user, employeeId, input);
  }

  @Post("corrections/:id/decision")
  decide(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(correctionDecisionSchema)) body: z.output<typeof correctionDecisionSchema>,
  ): Promise<AttendanceCorrection> {
    return this.attendance.decide(user, id, body);
  }

  @Get("locations")
  @RequireAccess("ATTENDANCE", "VIEW")
  locations(): Promise<WorkLocation[]> {
    return this.attendance.locations();
  }

  @Post("locations")
  @RequireAccess("ATTENDANCE", "EDIT")
  createLocation(@Body(new ZodValidationPipe(workLocationInputSchema)) body: z.output<typeof workLocationInputSchema>): Promise<WorkLocation> {
    return this.attendance.saveLocation(null, body);
  }

  @Put("locations/:id")
  @RequireAccess("ATTENDANCE", "EDIT")
  updateLocation(@Param("id") id: string, @Body(new ZodValidationPipe(workLocationInputSchema)) body: z.output<typeof workLocationInputSchema>): Promise<WorkLocation> {
    return this.attendance.saveLocation(id, body);
  }

  @Delete("locations/:id")
  @HttpCode(204)
  @RequireAccess("ATTENDANCE", "MANAGE")
  removeLocation(@Param("id") id: string): Promise<void> {
    return this.attendance.removeLocation(id);
  }
}
