import { Global, Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { PlatformsModule } from "../platforms/platforms.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { CrmGuard } from "./crm.guard";
import { LinkService } from "./link.service";
import { SessionService } from "./session.service";
import { WorkspacesService } from "../workspace/workspaces.service";

/** Global so every CRM module can use @Crm() and send invitation links without importing this module. */
@Global()
@Module({
  imports: [MailModule, PlatformsModule],
  controllers: [AuthController],
  providers: [AuthService, SessionService, CrmGuard, LinkService, WorkspacesService],
  exports: [SessionService, CrmGuard, LinkService, WorkspacesService],
})
export class AuthModule {}
