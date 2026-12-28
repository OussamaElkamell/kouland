import { Body, Controller, Delete, Get, Headers, HttpCode, Module, Param, ParseIntPipe, Post, Put, Query, Req, Res, type RawBodyRequest } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import {
  claimGithubInstallationSchema,
  createGithubRepositorySchema,
  finishGithubAppSchema,
  linkGithubRepositorySchema,
  startGithubAppSchema,
  type GithubAppRegistration,
  type GithubConnection,
  type GithubInstallation,
  type GithubRepository,
  type GithubRepositoryList,
  type GithubSetup,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { AdminOnly, Crm, RequireAccess } from "../auth/crm.guard";
import { appUrl } from "../common/urls";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { GithubService } from "./github.service";

/** Public: GitHub's events. Authenticated by the signature (X-Hub-Signature-256), not a CRM session. */
@Controller("webhooks/github")
@SkipThrottle()
export class GithubWebhookController {
  constructor(private readonly github: GithubService) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature?: string,
    @Headers("x-github-event") event?: string,
  ): Promise<{ received: true }> {
    await this.github.webhook(req.rawBody, signature, event);
    return { received: true };
  }
}

/**
 * Public: the App's "Setup URL". GitHub sends the browser here after an installation; it goes on to Settings → GitHub
 * in the right workspace, which adds the installation (signed in, as an administrator).
 */
@Controller("github/installed")
export class GithubInstalledController {
  @Get()
  back(@Query() query: Record<string, string | undefined>, @Res() res: Response): void {
    const params = new URLSearchParams();
    const workspace = GithubService.stateWorkspace(query.state);
    if (workspace) params.set("ws", workspace);
    if (query.installation_id && /^\d{1,15}$/.test(query.installation_id)) params.set("installation_id", query.installation_id);
    if (query.setup_action && /^[a-z_]{1,20}$/.test(query.setup_action)) params.set("setup_action", query.setup_action);
    res.redirect(`${appUrl()}/admin/settings/github?${params.toString()}`);
  }
}

/**
 * Public: where GitHub sends the browser with a one-time code after the App is registered. It goes on to
 * Settings → GitHub, which exchanges the code (signed in, as the administrator who started; `state` is checked then).
 */
@Controller("github/app-created")
export class GithubAppCreatedController {
  @Get()
  back(@Query() query: Record<string, string | undefined>, @Res() res: Response): void {
    const params = new URLSearchParams();
    const workspace = GithubService.stateWorkspace(query.state?.split(".")[0]);
    if (workspace) params.set("ws", workspace);
    if (query.code && /^[A-Za-z0-9_-]{1,200}$/.test(query.code)) params.set("app_code", query.code);
    if (query.state && /^[A-Za-z0-9_.-]{1,1000}$/.test(query.state)) params.set("app_state", query.state);
    res.redirect(`${appUrl()}/admin/settings/github?${params.toString()}`);
  }
}

@Controller("github")
@Crm()
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Get("setup")
  @RequireAccess("GITHUB", "VIEW")
  setup(): Promise<GithubSetup> {
    return this.github.setup();
  }

  @Get("connection")
  @AdminOnly()
  connection(): Promise<GithubConnection> {
    return this.github.connection();
  }

  /** Where the browser posts the App's manifest to register it. */
  @Post("app/registration")
  @AdminOnly()
  startApp(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(startGithubAppSchema)) body: z.output<typeof startGithubAppSchema>): Promise<GithubAppRegistration> {
    return this.github.startApp(user, body);
  }

  @Post("app")
  @HttpCode(204)
  @AdminOnly()
  finishApp(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(finishGithubAppSchema)) body: z.output<typeof finishGithubAppSchema>): Promise<void> {
    return this.github.finishApp(user, body);
  }

  @Delete("app")
  @HttpCode(204)
  @AdminOnly()
  removeApp(@CurrentUser() user: AuthUser): Promise<void> {
    return this.github.removeApp(user);
  }

  /** Sends the browser to GitHub to install the App on an organization. Opened by the browser, not fetched. */
  @Get("install")
  @AdminOnly()
  async install(@CurrentUser() user: AuthUser, @Res() res: Response): Promise<void> {
    res.redirect(await this.github.installUrl(user));
  }

  @Post("installations/claim")
  @AdminOnly()
  claim(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(claimGithubInstallationSchema)) body: z.output<typeof claimGithubInstallationSchema>): Promise<GithubInstallation> {
    return this.github.claim(user, body.installationId);
  }

  @Post("installations/refresh")
  @HttpCode(204)
  @AdminOnly()
  refresh(): Promise<void> {
    return this.github.refresh();
  }

  @Delete("installations/:id")
  @HttpCode(204)
  @AdminOnly()
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string): Promise<void> {
    return this.github.removeInstallation(user, id);
  }

  @Get("repositories")
  @RequireAccess("GITHUB", "VIEW")
  repositories(@CurrentUser() user: AuthUser): Promise<GithubRepositoryList> {
    return this.github.repositories(user);
  }

  @Post("repositories")
  @RequireAccess("GITHUB", "MANAGE")
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createGithubRepositorySchema)) body: z.output<typeof createGithubRepositorySchema>): Promise<GithubRepository> {
    return this.github.createRepository(user, body);
  }

  @Put("repositories/:repoId/platform")
  @HttpCode(204)
  @RequireAccess("GITHUB", "MANAGE")
  link(
    @CurrentUser() user: AuthUser,
    @Param("repoId", ParseIntPipe) repoId: number,
    @Body(new ZodValidationPipe(linkGithubRepositorySchema)) body: z.output<typeof linkGithubRepositorySchema>,
  ): Promise<void> {
    return this.github.linkRepository(user, repoId, body);
  }
}

@Module({
  controllers: [GithubWebhookController, GithubInstalledController, GithubAppCreatedController, GithubController],
  providers: [GithubService],
})
export class GithubModule {}
