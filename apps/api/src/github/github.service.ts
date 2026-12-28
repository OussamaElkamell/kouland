import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import type {
  createGithubRepositorySchema,
  finishGithubAppSchema,
  GithubActionKind,
  GithubAppRegistration,
  GithubConnection,
  GithubInstallation,
  GithubRepository,
  GithubRepositoryList,
  GithubSetup,
  GithubUnclaimed,
  linkGithubRepositorySchema,
  startGithubAppSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import { canUsePlatform, platformScope, type AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { decryptSecret, encryptSecret, integrationsKeySet, safeEqual, sign } from "../common/secrets";
import { appUrl, publicApiUrl } from "../common/urls";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId, enterWorkspace, runUnscoped } from "../workspace/context";
import {
  appManifest,
  appSettingsUrl,
  forgetAllTokens,
  forgetToken,
  github,
  githubConfig,
  githubWebhookSecret,
  GithubError,
  installationSettingsUrl,
  installUrl,
  newAppUrl,
  requireGithub,
  serverApp,
  toHttpError,
  useStoredApp,
  validGithubSignature,
  type GhInstallation,
  type GhNewApp,
  type GhRepository,
  type StoredGithubApp,
} from "./github-client";

export const GITHUB_WEBHOOK_PATH = "/api/webhooks/github";
export const GITHUB_INSTALLED_PATH = "/api/github/installed";
export const GITHUB_APP_CREATED_PATH = "/api/github/app-created";
/** GitHub's registration codes are valid one hour. */
const REGISTRATION_TTL_MS = 60 * 60_000;
/** The only row of github_app. */
const APP_ROW = "app";

type InstallationRow = Prisma.GithubInstallationGetPayload<object>;
const PLATFORM_REF = { select: { id: true, name: true, slug: true, color: true, logoUrl: true } } as const;

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(private readonly prisma: PrismaService) {
    useStoredApp(() => this.storedApp());
  }

  /** The App registered from the CRM. Null when there is none, or when its key can no longer be read (INTEGRATIONS_KEY changed): it can then be registered again. */
  private async storedApp(): Promise<StoredGithubApp | null> {
    const row = await this.prisma.githubApp.findUnique({ where: { id: APP_ROW } });
    if (!row) return null;
    try {
      return {
        appId: row.appId,
        slug: row.slug,
        ownerLogin: row.ownerLogin,
        ownerType: row.ownerType,
        privateKey: decryptSecret(row.privateKeyEnc),
        webhookSecret: row.webhookSecretEnc ? decryptSecret(row.webhookSecretEnc) : null,
      };
    } catch {
      this.logger.error("The GitHub App's key cannot be read: INTEGRATIONS_KEY is missing or has changed. Set it back, or set up GitHub again.");
      return null;
    }
  }

  async setup(): Promise<GithubSetup> {
    const server = serverApp();
    const stored = server ? null : await this.storedApp();
    const config = server ?? stored;
    return {
      configured: config !== null,
      source: server ? "SERVER" : stored ? "CRM" : null,
      canRegister: integrationsKeySet(),
      webhook: (await githubWebhookSecret()) !== null,
      appSettingsUrl: stored ? appSettingsUrl(stored) : null,
      webhookUrl: `${publicApiUrl()}${GITHUB_WEBHOOK_PATH}`,
      setupUrl: `${publicApiUrl()}${GITHUB_INSTALLED_PATH}`,
      appUrl: config ? `https://github.com/apps/${config.slug}` : null,
    };
  }

  /**
   * Starts registering the App (GitHub's manifest flow). `state` is signed and ties GitHub's answer to this
   * administrator and workspace, so nobody can slip their own App into the CRM.
   */
  async startApp(user: AuthUser, input: z.output<typeof startGithubAppSchema>): Promise<GithubAppRegistration> {
    await this.refuseIfConfigured();
    const payload = Buffer.from(JSON.stringify({ u: user.id, w: user.workspaceId, n: randomBytes(8).toString("hex"), e: Date.now() + REGISTRATION_TTL_MS })).toString("base64url");
    const manifest = appManifest({
      home: appUrl(),
      created: `${publicApiUrl()}${GITHUB_APP_CREATED_PATH}`,
      installed: `${publicApiUrl()}${GITHUB_INSTALLED_PATH}`,
      webhook: `${publicApiUrl()}${GITHUB_WEBHOOK_PATH}`,
    });
    return { url: newAppUrl(input.organization, `${payload}.${sign(payload)}`), manifest: JSON.stringify(manifest) };
  }

  /** Exchanges GitHub's code for the App and keeps it, its key and webhook secret encrypted. */
  async finishApp(user: AuthUser, input: z.output<typeof finishGithubAppSchema>): Promise<void> {
    const [payload, signature] = input.state.split(".");
    if (!payload || !signature || !safeEqual(signature, sign(payload))) throw new BadRequestException("This answer from GitHub is not valid. Start again.");
    const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u: string; w: string; e: number };
    if (state.u !== user.id || state.w !== user.workspaceId || state.e < Date.now()) throw new BadRequestException("This GitHub setup expired or was started by someone else. Start again.");
    await this.refuseIfConfigured();
    let app: GhNewApp;
    try {
      app = await github.convertManifest(input.code);
    } catch (error) {
      if (error instanceof GithubError && (error.status === 404 || error.status === 422)) throw new BadRequestException("GitHub's code expired or was already used. Start again.");
      throw toHttpError(error, "The new App");
    }
    const data = {
      appId: String(app.id),
      slug: app.slug,
      name: app.name,
      ownerLogin: app.owner.login,
      ownerType: app.owner.type,
      privateKeyEnc: encryptSecret(app.pem),
      webhookSecretEnc: app.webhook_secret ? encryptSecret(app.webhook_secret) : null,
      createdById: user.id,
    };
    try {
      // Any row still there is one whose key cannot be read (refuseIfConfigured passed).
      await this.prisma.$transaction([this.prisma.githubApp.deleteMany({ where: { id: APP_ROW } }), this.prisma.githubApp.create({ data: { id: APP_ROW, ...data } })]);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw alreadySetUp();
      throw error;
    }
    forgetAllTokens();
    await this.log("app.created", app.name, user.id, { slug: app.slug, owner: app.owner.login });
  }

  /**
   * Forgets the App registered from the CRM, and this workspace's organizations with it. The App is shared by every
   * workspace, so it is refused while another one still uses it. Deleting the App itself is done on GitHub.
   */
  async removeApp(user: AuthUser): Promise<void> {
    if (serverApp()) throw new ConflictException("The GitHub App is set by the server's variables: remove them there.");
    const row = await this.prisma.githubApp.findUnique({ where: { id: APP_ROW } });
    if (!row) throw notFound("GitHub App");
    const others = await runUnscoped(() => this.prisma.githubInstallation.count({ where: { workspaceId: { not: user.workspaceId } } }));
    if (others > 0) throw new ConflictException("Another workspace still has organizations connected through this App. Remove them there first.");
    await this.prisma.githubInstallation.deleteMany();
    await this.prisma.githubApp.delete({ where: { id: APP_ROW } });
    forgetAllTokens();
    await this.log("app.removed", row.name, user.id, { slug: row.slug });
  }

  private async refuseIfConfigured(): Promise<void> {
    if (await githubConfig()) throw alreadySetUp();
  }

  async connection(): Promise<GithubConnection> {
    const setup = await this.setup();
    const [rows, actions] = await Promise.all([
      this.prisma.githubInstallation.findMany({ orderBy: { login: "asc" } }),
      this.prisma.githubAction.findMany({ orderBy: { createdAt: "desc" }, take: 100, include: { user: { select: { id: true, name: true } } } }),
    ]);
    return {
      setup,
      installations: rows.map(toInstallation),
      unclaimed: setup.configured ? await this.unclaimed() : [],
      actions: actions.map((row) => ({ id: row.id, action: row.action, target: row.target, by: row.user, createdAt: row.createdAt.toISOString() })),
    };
  }

  /** Installations of the App that no workspace has yet. Empty when GitHub cannot be reached: the page still opens. */
  private async unclaimed(): Promise<GithubUnclaimed[]> {
    let all: GhInstallation[];
    try {
      all = await github.installations();
    } catch (error) {
      this.logger.warn(`Could not list the App's installations: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
    const ids = all.map((item) => item.id);
    const claimed = await runUnscoped(() => this.prisma.githubInstallation.findMany({ where: { installationId: { in: ids } }, select: { installationId: true } }));
    const taken = new Set(claimed.map((row) => row.installationId));
    return all.filter((item) => !taken.has(item.id) && item.account).map((item) => ({ installationId: item.id, login: item.account!.login, accountType: item.account!.type }));
  }

  /** Where the administrator installs the App. `state` only carries the workspace back (claiming checks the rest). */
  async installUrl(user: AuthUser): Promise<string> {
    return installUrl(await requireGithub(), Buffer.from(JSON.stringify({ w: user.workspaceId })).toString("base64url"));
  }

  /** The workspace an installation return belongs to, read from `state`. */
  static stateWorkspace(state: string | undefined): string | null {
    try {
      const value = JSON.parse(Buffer.from(state ?? "", "base64url").toString("utf8")) as { w?: unknown };
      return typeof value.w === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(value.w) ? value.w : null;
    } catch {
      return null;
    }
  }

  /** Adds an installation of the App to this workspace, after GitHub confirms it exists. */
  async claim(user: AuthUser, installationId: number): Promise<GithubInstallation> {
    await requireGithub();
    let remote: GhInstallation;
    try {
      remote = await github.installation(installationId);
    } catch (error) {
      throw toHttpError(error, "This installation");
    }
    if (!remote.account) throw new BadRequestException("This installation has no account on GitHub.");
    const existing = await runUnscoped(() => this.prisma.githubInstallation.findUnique({ where: { installationId }, select: { workspaceId: true } }));
    if (existing && existing.workspaceId !== user.workspaceId) throw new ConflictException(`${remote.account.login} is already connected to another workspace.`);
    const data = { login: remote.account.login, accountType: remote.account.type, avatarUrl: remote.account.avatar_url ?? null, suspended: Boolean(remote.suspended_at) };
    const row = existing
      ? await this.prisma.githubInstallation.update({ where: { installationId }, data })
      : await this.prisma.githubInstallation.create({ data: { workspaceId: user.workspaceId, installationId, createdById: user.id, ...data } });
    if (!existing) await this.log("installation.added", `@${row.login}`, user.id, { installationId });
    return toInstallation(row);
  }

  /** Reads every installation again from GitHub: name, suspension, or removal from GitHub. */
  async refresh(): Promise<void> {
    await requireGithub();
    const rows = await this.prisma.githubInstallation.findMany();
    for (const row of rows) {
      try {
        const remote = await github.installation(row.installationId);
        const suspended = Boolean(remote.suspended_at);
        await this.prisma.githubInstallation.update({
          where: { id: row.id },
          data: { login: remote.account?.login ?? row.login, avatarUrl: remote.account?.avatar_url ?? row.avatarUrl, suspended },
        });
        if (suspended !== row.suspended) await this.log(suspended ? "installation.suspended" : "installation.unsuspended", `@${row.login}`, null, { installationId: row.installationId });
      } catch (error) {
        if (error instanceof GithubError && error.status === 404) {
          await this.prisma.githubInstallation.delete({ where: { id: row.id } });
          await this.log("installation.deleted", `@${row.login}`, null, { installationId: row.installationId });
          forgetToken(row.installationId);
          continue;
        }
        throw toHttpError(error, `@${row.login}`);
      }
    }
  }

  /** Disconnects the organization from the CRM only: the App stays installed on GitHub until uninstalled there. */
  async removeInstallation(user: AuthUser, id: string): Promise<void> {
    const row = await this.prisma.githubInstallation.findUnique({ where: { id } });
    if (!row) throw notFound("GitHub organization");
    await this.prisma.githubInstallation.delete({ where: { id } });
    forgetToken(row.installationId);
    await this.log("installation.removed", `@${row.login}`, user.id, { installationId: row.installationId });
  }

  /** Every repository of the connected organizations, with its platform. Accounts limited to some platforms do not see repositories linked to other platforms. */
  async repositories(user: AuthUser): Promise<GithubRepositoryList> {
    await requireGithub();
    const [rows, links] = await Promise.all([
      this.prisma.githubInstallation.findMany({ orderBy: { login: "asc" } }),
      this.prisma.githubRepoLink.findMany({ include: { platform: PLATFORM_REF } }),
    ]);
    const byRepo = new Map(links.map((link) => [link.repoId, link]));
    const failed: string[] = [];
    const lists = await Promise.all(
      rows.map(async (row) => {
        if (row.suspended) {
          failed.push(row.login);
          return [];
        }
        try {
          return (await github.repositories(row.installationId)).map((repo) => ({ repo, row }));
        } catch (error) {
          this.logger.warn(`Could not read the repositories of @${row.login}: ${error instanceof Error ? error.message : String(error)}`);
          failed.push(row.login);
          return [];
        }
      }),
    );
    const scope = platformScope(user);
    const items = lists
      .flat()
      .map(({ repo, row }) => toRepository(repo, row, byRepo.get(repo.id)?.platform ?? null))
      .filter((repo) => scope === null || repo.platform === null || scope.includes(repo.platform.id))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    return { items, failed: failed.sort() };
  }

  async createRepository(user: AuthUser, input: z.output<typeof createGithubRepositorySchema>): Promise<GithubRepository> {
    const row = await this.installationOf(input.installationId);
    if (row.accountType !== "Organization") throw new BadRequestException("Repositories can only be created in an organization.");
    const platform = input.platformId ? await this.platformFor(user, input.platformId) : null;
    let repo: GhRepository;
    try {
      repo = await github.createRepository(row.installationId, row.login, input);
    } catch (error) {
      throw toHttpError(error, input.template ? `The template ${input.template}` : `@${row.login}`);
    }
    await this.log("repository.created", repo.full_name, user.id, { private: repo.private, template: input.template });
    if (platform) {
      await this.prisma.githubRepoLink.create({ data: { workspaceId: user.workspaceId, installationId: row.id, repoId: repo.id, fullName: repo.full_name, platformId: platform.id } });
      await this.log("repository.linked", repo.full_name, user.id, { platform: platform.name });
    }
    return toRepository(repo, row, platform);
  }

  /** Links a repository to a platform, or unlinks it (platformId null). */
  async linkRepository(user: AuthUser, repoId: number, input: z.output<typeof linkGithubRepositorySchema>): Promise<void> {
    const row = await this.installationOf(input.installationId);
    let repo: GhRepository | undefined;
    try {
      repo = (await github.repositories(row.installationId)).find((item) => item.id === repoId);
    } catch (error) {
      throw toHttpError(error, `@${row.login}`);
    }
    if (!repo) throw notFound("Repository");
    const current = await this.prisma.githubRepoLink.findUnique({ where: { workspaceId_repoId: { workspaceId: user.workspaceId, repoId } }, include: { platform: { select: { id: true, name: true } } } });
    if (current && !canUsePlatform(user, current.platformId)) throw new ForbiddenException("This repository is linked to a platform you do not have.");
    if (input.platformId === null) {
      if (!current) return;
      await this.prisma.githubRepoLink.delete({ where: { id: current.id } });
      await this.log("repository.unlinked", repo.full_name, user.id, { platform: current.platform.name });
      return;
    }
    const platform = await this.platformFor(user, input.platformId);
    if (current?.platformId === platform.id) return;
    await this.prisma.githubRepoLink.upsert({
      where: { workspaceId_repoId: { workspaceId: user.workspaceId, repoId } },
      create: { workspaceId: user.workspaceId, installationId: row.id, repoId, fullName: repo.full_name, platformId: platform.id },
      update: { installationId: row.id, fullName: repo.full_name, platformId: platform.id },
    });
    await this.log("repository.linked", repo.full_name, user.id, { platform: platform.name });
  }

  /** GitHub's events. Authenticated by the signature (X-Hub-Signature-256), not a CRM session. */
  async webhook(rawBody: Buffer | undefined, signature: string | undefined, event: string | undefined): Promise<void> {
    const secret = await githubWebhookSecret();
    if (!secret) throw new ForbiddenException("GitHub webhooks are not set up.");
    if (!rawBody?.length || !validGithubSignature(secret, rawBody, signature)) {
      this.logger.warn("Refused a GitHub webhook with a bad signature. Check the App's webhook secret.");
      throw new ForbiddenException("Invalid GitHub signature.");
    }
    let payload: { action?: string; installation?: { id?: number; account?: { login?: string } }; repositories_removed?: { id: number }[] };
    try {
      payload = JSON.parse(rawBody.toString("utf8")) as typeof payload;
    } catch {
      throw new BadRequestException("Invalid JSON.");
    }
    const installationId = payload.installation?.id;
    if (!installationId || (event !== "installation" && event !== "installation_repositories")) return;
    // GitHub knows nothing of workspaces: the installation belongs to one.
    const row = await runUnscoped(() => this.prisma.githubInstallation.findUnique({ where: { installationId } }));
    if (!row) return;
    enterWorkspace(row.workspaceId);
    if (event === "installation") {
      if (payload.action === "deleted") {
        await this.prisma.githubInstallation.delete({ where: { id: row.id } });
        forgetToken(installationId);
        await this.log("installation.deleted", `@${row.login}`, null, { installationId });
      } else if (payload.action === "suspend" || payload.action === "unsuspend") {
        await this.prisma.githubInstallation.update({ where: { id: row.id }, data: { suspended: payload.action === "suspend" } });
        await this.log(payload.action === "suspend" ? "installation.suspended" : "installation.unsuspended", `@${row.login}`, null, { installationId });
      }
      return;
    }
    const removed = (payload.repositories_removed ?? []).map((repo) => repo.id).filter(Number.isInteger);
    if (payload.action === "removed" && removed.length) await this.prisma.githubRepoLink.deleteMany({ where: { installationId: row.id, repoId: { in: removed } } });
  }

  private async installationOf(id: string): Promise<InstallationRow> {
    const row = await this.prisma.githubInstallation.findUnique({ where: { id } });
    if (!row) throw notFound("GitHub organization");
    if (row.suspended) throw new ConflictException(`The App is suspended on @${row.login}: unsuspend it on GitHub first.`);
    return row;
  }

  private async platformFor(user: AuthUser, platformId: string) {
    const platform = await this.prisma.platform.findUnique({ where: { id: platformId }, ...PLATFORM_REF });
    if (!platform || !canUsePlatform(user, platform.id)) throw notFound("Platform");
    return platform;
  }

  private async log(action: GithubActionKind, target: string, userId: string | null, data?: Prisma.InputJsonValue): Promise<void> {
    await this.prisma.githubAction.create({ data: { workspaceId: currentWorkspaceId(), action, target, userId, data } });
  }
}

function alreadySetUp(): ConflictException {
  return new ConflictException("GitHub is already set up.");
}

function toInstallation(row: InstallationRow): GithubInstallation {
  return {
    id: row.id,
    installationId: row.installationId,
    login: row.login,
    accountType: row.accountType,
    avatarUrl: row.avatarUrl,
    suspended: row.suspended,
    settingsUrl: installationSettingsUrl(row.login, row.accountType, row.installationId),
    createdAt: row.createdAt.toISOString(),
  };
}

function toRepository(repo: GhRepository, row: InstallationRow, platform: GithubRepository["platform"]): GithubRepository {
  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    owner: repo.owner.login,
    description: repo.description,
    private: repo.private,
    archived: repo.archived,
    isTemplate: Boolean(repo.is_template),
    url: repo.html_url,
    defaultBranch: repo.default_branch ?? null,
    pushedAt: repo.pushed_at ?? null,
    installation: { id: row.id, login: row.login },
    platform,
  };
}
