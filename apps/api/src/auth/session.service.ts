import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import type { CookieOptions, Request, Response } from "express";
import { noAccess, PERMISSION_AREAS, type AccessMap } from "@kouland/contracts";
import { PrismaService } from "../prisma/prisma.service";
import type { Account, AuthUser } from "./auth-user";

export const SESSION_COOKIE = "kouland_session";
const SESSION_DAYS = 14;
/** lastSeenAt is written at most this often, so every request does not cost a database write. */
const TOUCH_EVERY_MS = 5 * 60_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Reads one cookie from the Cookie header (no cookie-parser needed for a single cookie). */
export function readCookie(header: string | string[] | undefined, name: string): string | undefined {
  const raw = Array.isArray(header) ? header.join("; ") : header;
  if (!raw) return undefined;
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

/**
 * Database sessions: the browser keeps a random token in an httpOnly cookie, the database keeps its hash.
 * Signing out, deactivating an account or changing a password ends sessions immediately.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Starts a session, sets the cookie and returns the signed-in account. */
  async create(userId: string, userAgent: string | undefined, response: Response): Promise<Account> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    await this.prisma.session.create({
      data: { tokenHash: hashToken(token), userId, expiresAt, userAgent: userAgent?.slice(0, 300) },
    });
    response.cookie(SESSION_COOKIE, token, { ...this.cookieOptions(response), expires: expiresAt });
    const account = await this.resolveToken(token);
    if (!account) throw new Error("New session could not be read back");
    return account;
  }

  /** The account behind the request's cookie, or null when there is none, it expired or the account is inactive. */
  async resolve(request: Pick<Request, "headers">): Promise<Account | null> {
    const token = readCookie(request.headers.cookie, SESSION_COOKIE);
    return token ? this.resolveToken(token) : null;
  }

  private async resolveToken(token: string): Promise<Account | null> {
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!session || session.expiresAt <= new Date() || !session.user.isActive) return null;

    if (Date.now() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    }
    const { user } = session;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      locale: user.locale,
      isOwner: user.isOwner,
      lastWorkspaceId: user.lastWorkspaceId,
      sessionId: session.id,
    };
  }

  /**
   * The account in a workspace: `wanted` (the id or slug the browser tab sends), or without one the last workspace it
   * used, else its first. Null when the account may not open that workspace (or any). Owners may open every
   * workspace, as administrators.
   */
  async inWorkspace(account: Account, wanted?: string | null): Promise<AuthUser | null> {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId: account.id, isActive: true, workspace: { isArchived: false } },
      include: { permissions: true, platforms: { select: { platformId: true } }, workspace: { select: { id: true, slug: true, createdAt: true } } },
      orderBy: { workspace: { createdAt: "asc" } },
    });
    const matches = (id: string, slug: string, key: string | null | undefined) => key != null && (key === id || key === slug);
    // A tab that names its workspace gets exactly that one or nothing, never another workspace's data.
    const member = wanted
      ? memberships.find((m) => matches(m.workspace.id, m.workspace.slug, wanted))
      : (memberships.find((m) => m.workspace.id === account.lastWorkspaceId) ?? memberships[0]);

    if (member) {
      const access: AccessMap = noAccess();
      for (const permission of member.permissions) access[permission.area] = permission.level;
      const admin = member.role === "ADMIN" || account.isOwner;
      if (admin) for (const area of PERMISSION_AREAS) access[area] = "MANAGE";
      return {
        ...account,
        workspaceId: member.workspaceId,
        memberId: member.id,
        role: admin ? "ADMIN" : member.role,
        access,
        allPlatforms: admin || member.allPlatforms,
        platformIds: member.platforms.map((platform) => platform.platformId),
      };
    }
    if (!account.isOwner) return null;

    // An owner opening a workspace they are not a member of, or with no membership at all.
    const workspaces = await this.prisma.workspace.findMany({
      where: { isArchived: false },
      select: { id: true, slug: true, isPrimary: true },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    });
    const workspace = wanted
      ? workspaces.find((w) => matches(w.id, w.slug, wanted))
      : (workspaces.find((w) => w.id === account.lastWorkspaceId) ?? workspaces[0]);
    if (!workspace) return null;
    const access: AccessMap = noAccess();
    for (const area of PERMISSION_AREAS) access[area] = "MANAGE";
    return { ...account, workspaceId: workspace.id, memberId: null, role: "ADMIN", access, allPlatforms: true, platformIds: [] };
  }

  /** Remembers the workspace for the next new tab. */
  async rememberWorkspace(user: AuthUser): Promise<void> {
    if (user.lastWorkspaceId === user.workspaceId) return;
    await this.prisma.user.update({ where: { id: user.id }, data: { lastWorkspaceId: user.workspaceId } });
  }

  async destroy(sessionId: string, response: Response): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
    this.clearCookie(response);
  }

  /** Ends every session of an account, except optionally the current one. */
  async destroyAllFor(userId: string, exceptSessionId?: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
  }

  clearCookie(response: Response): void {
    response.clearCookie(SESSION_COOKIE, this.cookieOptions(response));
  }

  /**
   * httpOnly so scripts cannot read it; SameSite=Lax so other sites cannot send it with their requests. The website
   * (kouland.com) and the API (api.kouland.com) are the same site, so the browser sends it to the API. Set
   * COOKIE_DOMAIN=kouland.com to share it with the website too.
   * Secure (HTTPS only) when the request came over HTTPS, as Express sees it behind the host's proxy (TRUST_PROXY);
   * COOKIE_SECURE=true or false forces it.
   */
  private cookieOptions(response: Response): CookieOptions {
    const domain = this.config.get<string>("COOKIE_DOMAIN") || undefined;
    const forced = this.config.get<string>("COOKIE_SECURE");
    return {
      httpOnly: true,
      sameSite: "lax",
      secure: forced === "true" ? true : forced === "false" ? false : Boolean(response.req?.secure),
      path: "/",
      ...(domain ? { domain } : {}),
    };
  }
}
