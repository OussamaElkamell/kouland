import { Controller, Get, Module, type INestApplication, type MiddlewareConsumer, type NestModule } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { configureApp } from "../app.setup";
import { platformScope, type AuthUser } from "./auth-user";
import { AdminOnly, Crm, CrmGuard, OwnerOnly, RequireAccess } from "./crm.guard";
import { currentWorkspaceId, runRequest } from "../workspace/context";
import { SessionService } from "./session.service";

@Controller("probe")
@Crm()
class ProbeController {
  @Get("view")
  @RequireAccess("CUSTOMERS", "VIEW")
  view() {
    return { ok: true };
  }

  @Get("delete")
  @RequireAccess("CUSTOMERS", "MANAGE")
  remove() {
    return { ok: true };
  }

  @Get("admin")
  @AdminOnly()
  admin() {
    return { ok: true };
  }

  @Get("owner")
  @OwnerOnly()
  owner() {
    return { ok: true };
  }

  /** The workspace every query of the request is limited to. */
  @Get("workspace")
  workspace() {
    return { workspaceId: currentWorkspaceId() };
  }
}

const user = (overrides: Partial<AuthUser> = {}): AuthUser => ({
  id: "u1",
  email: "e@kouland.test",
  name: "E",
  isOwner: false,
  lastWorkspaceId: "w1",
  workspaceId: "w1",
  memberId: "m1",
  role: "EMPLOYEE",
  locale: "en",
  access: { CUSTOMERS: "EDIT", SALES: null, TICKETS: null, TASKS: null, EMAILS: null, RECRUITMENT: null, HR: null, ATTENDANCE: null, PAYROLL: null, PHONE: null, PAYMENTS: null, GITHUB: null },
  allPlatforms: false,
  platformIds: ["p1"],
  sessionId: "s1",
  ...overrides,
});

/** The account behind the cookie; inWorkspace gives it in the asked workspace (null: not allowed there). */
let signedIn: AuthUser | null = null;
const sessions = {
  resolve: async () => signedIn,
  inWorkspace: async (_account: AuthUser, wanted: string | null) => (signedIn && (!wanted || wanted === signedIn.workspaceId) ? signedIn : null),
  rememberWorkspace: async () => undefined,
};
const signIn = (account: AuthUser | null) => {
  signedIn = account;
};

@Module({ controllers: [ProbeController], providers: [CrmGuard, { provide: SessionService, useValue: sessions }] })
class ProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply((_req: unknown, _res: unknown, next: () => void) => runRequest(next)).forRoutes("*");
  }
}

describe("CrmGuard", () => {
  let app: INestApplication;

  beforeEach(async () => {
    signIn(null);
    const moduleRef = await Test.createTestingModule({
      imports: [ProbeModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(() => app.close());

  it("answers 401 without a session", async () => {
    signIn(null);
    const response = await request(app.getHttpServer()).get("/api/probe/view").expect(401);
    expect(response.body.statusCode).toBe(401);
  });

  it("lets an account through when its level is high enough", async () => {
    signIn(user());
    await request(app.getHttpServer()).get("/api/probe/view").expect(200);
  });

  it("answers 403 when the level is too low", async () => {
    signIn(user());
    await request(app.getHttpServer()).get("/api/probe/delete").expect(403);
  });

  it("keeps administrator routes for administrators", async () => {
    signIn(user({ role: "MANAGER", access: { CUSTOMERS: "MANAGE", SALES: "MANAGE", TICKETS: "MANAGE", TASKS: "MANAGE", EMAILS: "MANAGE", RECRUITMENT: "MANAGE", HR: "MANAGE", ATTENDANCE: "MANAGE", PAYROLL: "MANAGE", PHONE: "MANAGE", PAYMENTS: "MANAGE", GITHUB: "MANAGE" } }));
    await request(app.getHttpServer()).get("/api/probe/admin").expect(403);
    signIn(user({ role: "ADMIN", allPlatforms: true }));
    await request(app.getHttpServer()).get("/api/probe/admin").expect(200);
  });

  it("keeps owner routes for account owners", async () => {
    signIn(user({ role: "ADMIN" }));
    await request(app.getHttpServer()).get("/api/probe/owner").expect(403);
    signIn(user({ role: "ADMIN", isOwner: true }));
    await request(app.getHttpServer()).get("/api/probe/owner").expect(200);
  });

  it("limits the request to the tab's workspace", async () => {
    signIn(user());
    const response = await request(app.getHttpServer()).get("/api/probe/workspace").set("X-Workspace", "w1").expect(200);
    expect(response.body).toEqual({ workspaceId: "w1" });
  });

  it("answers 409 when the tab's workspace is not available to the account, never another workspace", async () => {
    signIn(user());
    const response = await request(app.getHttpServer()).get("/api/probe/workspace").set("X-Workspace", "w2").expect(409);
    expect(response.body.code).toBe("workspaceUnavailable");
  });
});

describe("platformScope", () => {
  it("is null (everything) for administrators and all-platform accounts", () => {
    expect(platformScope(user({ role: "ADMIN" }))).toBeNull();
    expect(platformScope(user({ allPlatforms: true }))).toBeNull();
  });

  it("is the given platforms otherwise", () => {
    expect(platformScope(user())).toEqual(["p1"]);
  });
});
