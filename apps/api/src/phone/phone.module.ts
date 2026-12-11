import { Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Logger, Module, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { Readable } from "node:stream";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import {
  callListQuerySchema,
  sendSmsSchema,
  smsListQuerySchema,
  startCallSchema,
  transferCallSchema,
  updateCallSchema,
  updatePhoneSettingsSchema,
  phoneNumberInputSchema,
  type PhoneNumber,
  type BrowserPhone,
  type Call,
  type Page,
  type PhoneSettings,
  type Sms,
  type TransferTargets,
} from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { AdminOnly, Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { publicApiUrl } from "../common/urls";
import { CustomersModule } from "../customers/customers.module";
import { PhoneService, type TwilioParams } from "./phone.service";
import { PhoneWorkspaceGuard } from "./phone-workspace.guard";
import { FreePbxService } from "./freepbx/freepbx.service";
import { PhoneNumbersService } from "./phone-numbers.service";
import { twilioAccount, validTwilioRequest } from "./twilio";

/**
 * Public: Twilio's webhooks for the company number. Each request must carry a valid X-Twilio-Signature (made with
 * the account's auth token over the exact address Twilio called), so nobody else can post fake calls or SMS.
 */
@Controller("twilio")
@SkipThrottle()
@UseGuards(PhoneWorkspaceGuard)
export class TwilioWebhookController {
  private readonly logger = new Logger(TwilioWebhookController.name);

  constructor(private readonly phone: PhoneService) {}

  private verified(req: Request): TwilioParams {
    const config = twilioAccount();
    const params = Object.fromEntries(Object.entries((req.body ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    const url = `${publicApiUrl()}${req.originalUrl}`;
    if (!config || !validTwilioRequest(config.authToken, url, params, req.header("x-twilio-signature"))) {
      this.logger.warn(`Refused a Twilio request with a bad signature for ${url}. Check PUBLIC_API_URL and TWILIO_AUTH_TOKEN.`);
      throw new ForbiddenException("Invalid Twilio signature.");
    }
    return params;
  }

  @Post("voice")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voice(@Req() req: Request): Promise<string> {
    return this.phone.incomingCall(this.verified(req));
  }

  @Post("voice/dial")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voiceDial(@Req() req: Request, @Query("call") call: string, @Query("step") step: string, @Query("route") route: string | undefined): Promise<string> {
    return this.phone.incomingDialResult(call, Number(step) || 0, route ?? "", this.verified(req));
  }

  /** The phone menu: the key the caller pressed (or none). */
  @Post("voice/menu")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voiceMenu(@Req() req: Request, @Query("call") call: string, @Query("try") attempt: string): Promise<string> {
    return this.phone.menuChoice(call, Number(attempt) || 0, this.verified(req));
  }

  /** The platform menu (a number of several platforms): the key the caller pressed (or none). */
  @Post("voice/platform")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voicePlatform(@Req() req: Request, @Query("call") call: string, @Query("try") attempt: string): Promise<string> {
    return this.phone.platformChoice(call, Number(attempt) || 0, this.verified(req));
  }

  /** The caller finished their voicemail and is still on the line. */
  @Post("voice/voicemail/done")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voicemailDone(@Req() req: Request): Promise<string> {
    this.verified(req);
    return this.phone.voicemailDone();
  }

  /** Twilio saved a voicemail recording. */
  @Post("voice/voicemail")
  @HttpCode(204)
  async voicemail(@Req() req: Request, @Query("call") call: string): Promise<void> {
    await this.phone.voicemailSaved(call, this.verified(req));
  }

  /** Twilio saved the recording of an answered call (call recording on). */
  @Post("voice/recording")
  @HttpCode(204)
  async recording(@Req() req: Request, @Query("call") call: string): Promise<void> {
    await this.phone.recordingSaved(call, this.verified(req));
  }

  /** Read to a customer called from the CRM when they answer: "This call may be recorded". */
  @Post("voice/notice")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  notice(@Req() req: Request): Promise<string> {
    this.verified(req);
    return this.phone.recordingNotice();
  }

  /** A transfer: the music the caller hears while waiting in the queue. */
  @Post("voice/transfer/wait")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  transferWait(@Req() req: Request, @Query("call") call: string): Promise<string> {
    this.verified(req);
    return this.phone.holdMusic(call);
  }

  /** A transfer: the caller left the queue (the call ended, or they hung up while waiting). */
  @Post("voice/transfer/left")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  transferLeft(@Req() req: Request, @Query("call") call: string): Promise<string> {
    return this.phone.transferLeft(call, this.verified(req));
  }

  /** A transfer: a phone or browser rung for it answered. */
  @Post("voice/transfer/answer")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  transferAnswer(@Req() req: Request, @Query("call") call: string, @Query("user") user: string, @Query("phone") phone: string | undefined): Promise<string> {
    this.verified(req);
    return this.phone.transferAnswered(call, user ?? "", phone === "1");
  }

  /** A transfer: someone on a phone pressed a key to take it. */
  @Post("voice/transfer/take")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  transferTake(@Req() req: Request, @Query("call") call: string, @Query("user") user: string): Promise<string> {
    return this.phone.takeTransfer(call, user ?? "", this.verified(req).Digits ?? "");
  }

  /** A transfer nobody took: the call rings the person who transferred it again. */
  @Post("voice/transfer/back")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  transferBack(@Req() req: Request, @Query("call") call: string): Promise<string> {
    this.verified(req);
    return this.phone.transferBack(call);
  }

  /** One of the phones or browsers rung for an incoming call answered. */
  @Post("voice/answered")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  voiceAnswered(@Req() req: Request, @Query("call") call: string, @Query("user") user: string): Promise<string> {
    this.verified(req);
    return this.phone.incomingAnswered(call, user ?? "");
  }

  /** The TwiML App's voice address: a call placed from the CRM in a browser. */
  @Post("client")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  client(@Req() req: Request): Promise<string> {
    return this.phone.callFromBrowser(this.verified(req));
  }

  @Post("outbound")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  outbound(@Req() req: Request, @Query("call") call: string, @Query("to") to: string): Promise<string> {
    this.verified(req);
    return this.phone.outboundAnswered(call, to);
  }

  @Post("outbound/dial")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  outboundDial(@Req() req: Request, @Query("call") call: string): Promise<string> {
    return this.phone.outboundDialResult(call, this.verified(req));
  }

  @Post("status")
  @HttpCode(204)
  status(@Req() req: Request): Promise<void> {
    return this.phone.callStatus(this.verified(req));
  }

  @Post("sms")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  sms(@Req() req: Request): Promise<string> {
    return this.phone.incomingSms(this.verified(req));
  }

  @Post("sms/status")
  @HttpCode(204)
  smsStatus(@Req() req: Request): Promise<void> {
    return this.phone.smsStatus(this.verified(req));
  }
}

@Controller("calls")
@Crm()
export class CallsController {
  constructor(private readonly phone: PhoneService) {}

  @Get()
  @RequireAccess("PHONE", "VIEW")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(callListQuerySchema)) query: z.output<typeof callListQuerySchema>): Promise<Page<Call>> {
    return this.phone.listCalls(user, query);
  }

  /** The browser phone: a Twilio Voice token or the person's PBX extension, or `enabled: false`. */
  @Get("browser")
  @RequireAccess("PHONE", "VIEW")
  browserPhone(@CurrentUser() user: AuthUser): Promise<BrowserPhone> {
    return this.phone.browserPhone(user);
  }

  /** A call from the browser: recorded here first, then placed by the browser through Twilio. */
  @Post("browser")
  @RequireAccess("PHONE", "EDIT")
  startBrowser(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(startCallSchema)) body: z.output<typeof startCallSchema>): Promise<Call> {
    return this.phone.startBrowserCall(user, body);
  }

  /** Where an incoming call can be transferred: departments and people who can take calls. */
  @Get("transfer-targets")
  @RequireAccess("PHONE", "EDIT")
  transferTargets(@CurrentUser() user: AuthUser): Promise<TransferTargets> {
    return this.phone.transferTargets(user);
  }

  /** Transfers an incoming call in progress: the caller waits with music until the department or person takes it. */
  @Post(":id/transfer")
  @RequireAccess("PHONE", "EDIT")
  transfer(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(transferCallSchema)) body: z.output<typeof transferCallSchema>): Promise<Call> {
    return this.phone.transfer(user, id, body);
  }

  /** Click-to-call: rings the employee's phone, then the customer. */
  @Post()
  @RequireAccess("PHONE", "EDIT")
  start(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(startCallSchema)) body: z.output<typeof startCallSchema>): Promise<Call> {
    return this.phone.startCall(user, body);
  }

  /** The voicemail left on a missed call, as MP3 (streamed from Twilio, never stored by the CRM). */
  @Get(":id/voicemail")
  @RequireAccess("PHONE", "VIEW")
  async voicemail(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    streamAudio(await this.phone.voicemailAudio(user, id), res);
  }

  /** The recording of an answered call (call recording on), as MP3 streamed from Twilio. */
  @Get(":id/recording")
  @RequireAccess("PHONE", "VIEW")
  async recording(@CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response): Promise<void> {
    streamAudio(await this.phone.recordingAudio(user, id), res);
  }

  @Patch(":id")
  @RequireAccess("PHONE", "VIEW")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body(new ZodValidationPipe(updateCallSchema)) body: z.output<typeof updateCallSchema>): Promise<Call> {
    return this.phone.updateCall(user, id, body);
  }
}

function streamAudio(audio: globalThis.Response, res: Response): void {
  // MP3 from Twilio, WAV from the PBX.
  res.setHeader("Content-Type", audio.headers.get("content-type")?.startsWith("audio/") ? audio.headers.get("content-type")! : "audio/mpeg");
  res.setHeader("Cache-Control", "private, max-age=3600");
  const length = audio.headers.get("content-length");
  if (length) res.setHeader("Content-Length", length);
  Readable.fromWeb(audio.body as unknown as import("node:stream/web").ReadableStream).pipe(res);
}

@Controller("sms")
@Crm()
export class SmsController {
  constructor(private readonly phone: PhoneService) {}

  @Get()
  @RequireAccess("PHONE", "VIEW")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(smsListQuerySchema)) query: z.output<typeof smsListQuerySchema>): Promise<Page<Sms>> {
    return this.phone.listSms(user, query);
  }

  @Post()
  @RequireAccess("PHONE", "EDIT")
  send(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(sendSmsSchema)) body: z.output<typeof sendSmsSchema>): Promise<Sms> {
    return this.phone.sendSms(user, body);
  }
}

@Controller("settings/phone")
@Crm()
@AdminOnly()
export class PhoneSettingsController {
  constructor(
    private readonly phone: PhoneService,
    private readonly numbers: PhoneNumbersService,
  ) {}

  @Get()
  get(): Promise<PhoneSettings> {
    return this.phone.getSettings();
  }

  @Put()
  update(@Body(new ZodValidationPipe(updatePhoneSettingsSchema)) body: z.output<typeof updatePhoneSettingsSchema>): Promise<PhoneSettings> {
    return this.phone.updateSettings(body);
  }

  /** The workspace's numbers, each for no platform (the main line), one, or several. */
  @Post("numbers")
  createNumber(@Body(new ZodValidationPipe(phoneNumberInputSchema)) body: z.output<typeof phoneNumberInputSchema>): Promise<PhoneNumber> {
    return this.numbers.create(body);
  }

  @Patch("numbers/:id")
  updateNumber(@Param("id") id: string, @Body(new ZodValidationPipe(phoneNumberInputSchema)) body: z.output<typeof phoneNumberInputSchema>): Promise<PhoneNumber> {
    return this.numbers.update(id, body);
  }

  @Delete("numbers/:id")
  @HttpCode(204)
  removeNumber(@Param("id") id: string): Promise<void> {
    return this.numbers.remove(id);
  }
}

@Module({
  imports: [CustomersModule],
  controllers: [TwilioWebhookController, CallsController, SmsController, PhoneSettingsController],
  providers: [PhoneService, PhoneNumbersService, PhoneWorkspaceGuard, FreePbxService],
})
export class PhoneModule {}
