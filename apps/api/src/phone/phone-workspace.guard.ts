import { Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { enterWorkspace } from "../workspace/context";
import { primaryWorkspaceId, workspaceOf } from "../workspace/resolve";
import { PhoneNumbersService } from "./phone-numbers.service";

const text = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 100) : null);

/**
 * Twilio's webhooks carry no CRM session: each one works in the workspace of the call or SMS it is about (the
 * `call` address parameter, the browser call's id, or Twilio's call or message id). A new incoming call or SMS goes
 * to the workspace that owns the number called, else (the server's own number) to the primary workspace. It only
 * chooses the workspace: the controller still checks Twilio's signature.
 */
@Injectable()
export class PhoneWorkspaceGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: PhoneNumbersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const callId = text(req.query.call) ?? text(body.callId);
    const callSid = text(body.ParentCallSid) ?? text(body.CallSid);
    const smsSid = text(body.MessageSid) ?? text(body.SmsSid);
    const found =
      (callId && (await workspaceOf(() => this.prisma.call.findUnique({ where: { id: callId }, select: { workspaceId: true } })))) ||
      (callSid && (await workspaceOf(() => this.prisma.call.findUnique({ where: { twilioSid: callSid }, select: { workspaceId: true } })))) ||
      (smsSid && (await workspaceOf(() => this.prisma.smsMessage.findUnique({ where: { twilioSid: smsSid }, select: { workspaceId: true } })))) ||
      (await this.numbers.workspaceOfNumber(text(body.To) ?? text(body.Called))) ||
      null;
    enterWorkspace(found ?? (await primaryWorkspaceId(this.prisma)));
    return true;
  }
}
