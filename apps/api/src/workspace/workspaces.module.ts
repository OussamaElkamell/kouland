import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post } from "@nestjs/common";
import {
  createWorkspaceSchema,
  onboardingStepInputSchema,
  updateWorkspaceSchema,
  type CreatedWorkspace,
  type CurrentWorkspace,
  type OnboardingStep,
  type Workspace,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { AdminOnly, Crm, OwnerOnly } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { WorkspacesService } from "./workspaces.service";

/** Account owners: every workspace. */
@Controller("workspaces")
@Crm()
@OwnerOnly()
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  list(): Promise<Workspace[]> {
    return this.workspaces.list();
  }

  @Post()
  create(
    @CurrentUser() owner: AuthUser,
    @Body(new ZodValidationPipe(createWorkspaceSchema)) body: z.output<typeof createWorkspaceSchema>,
  ): Promise<CreatedWorkspace> {
    return this.workspaces.create(owner, body);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body(new ZodValidationPipe(updateWorkspaceSchema)) body: z.output<typeof updateWorkspaceSchema>): Promise<Workspace> {
    return this.workspaces.update(id, body);
  }
}

/** The browser tab's workspace: its details (everyone) and its setup (administrators). */
@Controller("workspace")
@Crm()
export class CurrentWorkspaceController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  current(@CurrentUser() user: AuthUser): Promise<CurrentWorkspace> {
    return this.workspaces.current(user.workspaceId);
  }

  @Patch()
  @AdminOnly()
  update(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateWorkspaceSchema)) body: z.output<typeof updateWorkspaceSchema>,
  ): Promise<CurrentWorkspace> {
    return this.workspaces.updateCurrent(user.workspaceId, body);
  }

  /** A first-time setup step was done or skipped. */
  @Post("onboarding")
  @HttpCode(200)
  @AdminOnly()
  completeStep(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(onboardingStepInputSchema)) body: { step: OnboardingStep }): Promise<CurrentWorkspace> {
    return this.workspaces.completeStep(user.workspaceId, body.step);
  }
}

@Module({ controllers: [WorkspacesController, CurrentWorkspaceController] })
export class WorkspacesModule {}
