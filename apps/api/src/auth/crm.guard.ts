import {
  applyDecorators,
  CanActivate,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { levelAllows, type AccessLevel, type PermissionArea } from "@kouland/contracts";
import type { AuthenticatedRequest } from "./auth-user";
import { enterWorkspace } from "../workspace/context";
import { SessionService } from "./session.service";

/**
 * The workspace the browser tab works in (id or slug): the X-Workspace header the CRM sends with every request, or
 * `?ws=` on addresses the browser opens itself (mailbox sign-in, downloads).
 */
export function workspaceHeader(headers: Record<string, string | string[] | undefined>, query?: Record<string, unknown>): string | null {
  const value = headers["x-workspace"] ?? (typeof query?.ws === "string" ? query.ws : undefined);
  const one = Array.isArray(value) ? value[0] : value;
  return one?.trim().slice(0, 60) || null;
}

const ACCESS_KEY = "crm:access";
const ADMIN_KEY = "crm:admin";
const OWNER_KEY = "crm:owner";

/** The route needs at least `level` on `area` (VIEW to read, EDIT to create or change, MANAGE to delete). */
export const RequireAccess = (area: PermissionArea, level: AccessLevel) => SetMetadata(ACCESS_KEY, { area, level });
/** The route is for administrators only (accounts, platform settings). */
export const AdminOnly = () => SetMetadata(ADMIN_KEY, true);
/** The route is for account owners only (creating and archiving workspaces). */
export const OwnerOnly = () => SetMetadata(OWNER_KEY, true);

/**
 * Every CRM route goes through this guard: it signs the request in from the session cookie (401 without one) and
 * checks the route's RequireAccess / AdminOnly rule (403). Record-level checks (which platforms the account may
 * see) are done by the services with platformScope().
 */
@Injectable()
export class CrmGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const account = await this.sessions.resolve(request);
    if (!account) throw new UnauthorizedException("Please sign in.");
    const wanted = workspaceHeader(request.headers, (request as { query?: Record<string, unknown> }).query);
    const user = await this.sessions.inWorkspace(account, wanted);
    if (!user) {
      // The tab's workspace was removed or archived, or the account left it: the CRM reloads into another one.
      if (wanted) throw new ConflictException({ statusCode: 409, message: "This workspace is no longer available.", code: "workspaceUnavailable" });
      throw new ForbiddenException("You do not have access to any workspace.");
    }
    request.user = user;
    // Every database query of this request is limited to this workspace (see prisma.service.ts).
    enterWorkspace(user.workspaceId);
    void this.sessions.rememberWorkspace(user).catch(() => undefined);

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(ADMIN_KEY, targets) && user.role !== "ADMIN") {
      throw new ForbiddenException("Only administrators can do this.");
    }
    if (this.reflector.getAllAndOverride<boolean>(OWNER_KEY, targets) && !user.isOwner) {
      throw new ForbiddenException("Only account owners can do this.");
    }
    const rule = this.reflector.getAllAndOverride<{ area: PermissionArea; level: AccessLevel }>(ACCESS_KEY, targets);
    if (rule && !levelAllows(user.access[rule.area], rule.level)) {
      throw new ForbiddenException("You do not have access to this.");
    }
    return true;
  }
}

/** Marks a controller (or route) as part of the private CRM. */
export const Crm = () => applyDecorators(UseGuards(CrmGuard));
