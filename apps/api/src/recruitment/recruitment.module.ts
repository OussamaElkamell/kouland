import { Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  applicationListQuerySchema,
  applicationNoteSchema,
  updateApplicationSchema,
  type ApplicationDetail,
  type ApplicationEvent,
  type ApplicationList,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { RecruitmentService } from "./recruitment.service";

/** Job applications from the website, for people with Recruitment access. */
@Controller("recruitment/applications")
@Crm()
export class RecruitmentController {
  constructor(private readonly recruitment: RecruitmentService) {}

  @Get()
  @RequireAccess("RECRUITMENT", "VIEW")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(applicationListQuerySchema)) query: z.output<typeof applicationListQuerySchema>): Promise<ApplicationList> {
    return this.recruitment.list(user, query);
  }

  @Get(":id")
  @RequireAccess("RECRUITMENT", "VIEW")
  get(@Param("id") id: string): Promise<ApplicationDetail> {
    return this.recruitment.get(id);
  }

  /** The CV file, opened or downloaded by the browser. Never cached. */
  @Get(":id/cv")
  @RequireAccess("RECRUITMENT", "VIEW")
  async cv(@Param("id") id: string, @Query("download") download: string | undefined, @Res() res: Response): Promise<void> {
    const file = await this.recruitment.cv(id);
    const name = file.fileName.replace(/[\r\n"]/g, "");
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.data.length));
    res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(file.data);
  }

  @Patch(":id")
  @RequireAccess("RECRUITMENT", "EDIT")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(updateApplicationSchema)) body: z.output<typeof updateApplicationSchema>): Promise<ApplicationDetail> {
    return this.recruitment.update(user, id, body);
  }

  @Post(":id/notes")
  @RequireAccess("RECRUITMENT", "EDIT")
  addNote(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(applicationNoteSchema)) body: z.output<typeof applicationNoteSchema>): Promise<ApplicationEvent> {
    return this.recruitment.addNote(user, id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  @RequireAccess("RECRUITMENT", "MANAGE")
  remove(@Param("id") id: string): Promise<void> {
    return this.recruitment.remove(id);
  }
}

@Module({
  controllers: [RecruitmentController],
  providers: [RecruitmentService],
})
export class RecruitmentModule {}
