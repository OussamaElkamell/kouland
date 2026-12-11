import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, forwardRef } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  levelAllows,
  phoneMenuSchema,
  phonePromptsSchema,
  type Call,
  type PhonePrompts,
  type MenuLanguage,
  type PhoneMenu,
  type callListQuerySchema,
  type BrowserPhone,
  type PhoneSettings,
  type sendSmsSchema,
  type Sms,
  type smsListQuerySchema,
  type startCallSchema,
  type transferCallSchema,
  type TransferTargets,
  type updateCallSchema,
  type updatePhoneSettingsSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import { type AuthUser } from "../auth/auth-user";
import { customerScopeWhere, CustomerAccess } from "../customers/customer-access";
import { findCustomerByPhone } from "../common/phone-match";
import { notFound } from "../common/prisma-errors";
import { publicApiUrl } from "../common/urls";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  browserVoiceConfig,
  clientIdentity,
  createCall,
  endCall,
  fetchRecording,
  redirectCall,
  requireTwilio,
  requireTwilioSms,
  sendMessage,
  twilioConfig,
  twimlConfirm,
  twimlDial,
  twimlDialMany,
  twimlHold,
  twimlHoldMusic,
  twimlTakeFromQueue,
  TWIML_LEAVE_QUEUE,
  twimlMenu,
  twimlNotice,
  twimlSay,
  twimlVoicemail,
  userIdFromClient,
  voiceAccessToken,
  TWIML_EMPTY,
  TWIML_HANGUP,
} from "./twilio";
import { membersWithAccess, workspaceMembers } from "../workspace/members";
import { currentWorkspaceId } from "../workspace/context";
import { PhoneNumbersService, type Line } from "./phone-numbers.service";
import { phoneProvider } from "./provider";
import { freepbxConfig } from "./freepbx/ari";
import { FreePbxService } from "./freepbx/freepbx.service";

const FALLBACK_KEY = "phone.fallbackNumber";
const RING_KEY = "phone.ringSeconds";
const TOKEN_TTL = 3600;
/** A call started from the browser must reach Twilio within this time. */
const BROWSER_CALL_WINDOW_MS = 2 * 60_000;
const MENU_KEY = "phone.menu";
const RECORD_KEY = "phone.recordCalls";
const PROMPTS_KEY = "phone.prompts";
/** Longest voicemail, in seconds. */
const VOICEMAIL_MAX_SECONDS = 120;
/** After a caller who was offered voicemail hangs up: how long to wait for Twilio's recording before calling it missed. */
const VOICEMAIL_WAIT_MS = 90_000;

/** What the CRM says to callers, in the menu's language. */
/** How long the person who transferred a call has to wait, at most, past the ring time before it comes back to them. */
const TRANSFER_GRACE_MS = 5_000;

const SPOKEN: Record<
  MenuLanguage,
  {
    option: (label: string, digit: string) => string;
    invalid: string;
    nobody: (business: string) => string;
    voicemail: string;
    thanks: string;
    recorded: string;
    hold: string;
    transferOffer: (who: string, by: string) => string;
    transferTaken: string;
  }
> = {
  en: {
    option: (label, digit) => `For ${label}, press ${digit}.`,
    invalid: "Sorry, that is not one of the options.",
    nobody: (business) => `Thank you for calling ${business}. No one can take your call right now. Please try again later.`,
    voicemail: "No one can take your call right now. Please leave a message after the beep. Press the pound key or hang up when you are done.",
    thanks: "Thank you. Goodbye.",
    recorded: "This call may be recorded.",
    hold: "Please hold while we transfer your call.",
    transferOffer: (who, by) => `A call from ${who}, transferred by ${by}. Press 1 to take it.`,
    transferTaken: "Someone else already took this call. Goodbye.",
  },
  fr: {
    option: (label, digit) => `Pour ${label}, tapez ${digit}.`,
    invalid: "Désolé, ce choix n'existe pas.",
    nobody: (business) => `Merci d'avoir appelé ${business}. Personne ne peut prendre votre appel pour le moment. Veuillez rappeler plus tard.`,
    voicemail: "Personne ne peut prendre votre appel pour le moment. Laissez un message après le bip. Appuyez sur dièse ou raccrochez quand vous avez terminé.",
    thanks: "Merci. Au revoir.",
    recorded: "Cet appel peut être enregistré.",
    hold: "Veuillez patienter, nous transférons votre appel.",
    transferOffer: (who, by) => `Un appel de ${who}, transféré par ${by}. Tapez 1 pour le prendre.`,
    transferTaken: "Quelqu'un d'autre a déjà pris cet appel. Au revoir.",
  },
  es: {
    option: (label, digit) => `Para ${label}, marque ${digit}.`,
    invalid: "Lo sentimos, esa opción no existe.",
    nobody: (business) => `Gracias por llamar a ${business}. Nadie puede atender su llamada en este momento. Por favor, vuelva a llamar más tarde.`,
    voicemail: "Nadie puede atender su llamada en este momento. Deje un mensaje después del tono. Pulse la tecla almohadilla o cuelgue cuando termine.",
    thanks: "Gracias. Adiós.",
    recorded: "Esta llamada puede ser grabada.",
    hold: "Por favor, espere mientras transferimos su llamada.",
    transferOffer: (who, by) => `Una llamada de ${who}, transferida por ${by}. Marque 1 para atenderla.`,
    transferTaken: "Otra persona ya atendió esta llamada. Adiós.",
  },
};

/**
 * Who an incoming call rings first: "owner" (the customer's employee, as without a menu), "d:<id>" (a department's
 * members with phone access), "u:<id>" (one person, with nothing after: a transferred call coming back) or
 * "n:<number>" (a fixed number). Carried in Twilio's callback addresses.
 */
type Route = string;
const OWNER_ROUTE: Route = "owner";

const CALL_SELECT = {
  id: true,
  direction: true,
  status: true,
  fromNumber: true,
  toNumber: true,
  durationSec: true,
  notes: true,
  startedAt: true,
  endedAt: true,
  voicemailUrl: true,
  voicemailSec: true,
  recordingUrl: true,
  recordingSec: true,
  customer: { select: { id: true, displayName: true } },
  user: { select: { id: true, name: true } },
  platform: { select: { id: true, name: true, slug: true, color: true, logoUrl: true } },
} satisfies Prisma.CallSelect;

const toCall = ({ customer, startedAt, endedAt, voicemailUrl, voicemailSec, recordingUrl, recordingSec, ...row }: Prisma.CallGetPayload<{ select: typeof CALL_SELECT }>): Call => ({
  ...row,
  customer: customer ? { id: customer.id, name: customer.displayName } : null,
  startedAt: startedAt.toISOString(),
  endedAt: endedAt?.toISOString() ?? null,
  voicemailSec: voicemailUrl ? (voicemailSec ?? 0) : null,
  recordingSec: recordingUrl ? (recordingSec ?? 0) : null,
});

const SMS_SELECT = {
  id: true,
  direction: true,
  fromNumber: true,
  toNumber: true,
  body: true,
  status: true,
  createdAt: true,
  customer: { select: { id: true, displayName: true } },
  user: { select: { id: true, name: true } },
} satisfies Prisma.SmsMessageSelect;

const toSms = ({ customer, createdAt, ...row }: Prisma.SmsMessageGetPayload<{ select: typeof SMS_SELECT }>): Sms => ({
  ...row,
  customer: customer ? { id: customer.id, name: customer.displayName } : null,
  createdAt: createdAt.toISOString(),
});

/** Twilio sends form fields; these are the ones used. */
export type TwilioParams = Record<string, string>;

/**
 * The company's Twilio number in the CRM.
 *
 * Incoming calls ring the phone of the employee who looks after the caller (the owner of their latest open
 * opportunity, else whoever last spoke with them), then the default number set by the administrator. Click-to-call
 * rings the employee's own phone first, then connects the customer with the company number shown. Every call and
 * SMS with a known customer goes into their history; employees add notes to calls.
 *
 * With the phone menu on, callers first hear a greeting and choose a department (or a fixed number) with a key; no
 * key goes on as without the menu. With voicemail on, a caller nobody answered can leave a message, which is played
 * back on the call in the CRM.
 *
 * With call recording on, callers hear "This call may be recorded" (customers called from the CRM hear it when they
 * answer) and both sides of each answered call are recorded, played back on the call in the CRM.
 *
 * When calls in the browser are set up (Twilio API key and TwiML App), the CRM open in a browser is a phone too:
 * the employee's browser rings at the same time as their phone, the default number's step also rings the browsers of
 * everyone who can edit customers, and employees call customers from the browser.
 */
@Injectable()
export class PhoneService {
  private readonly logger = new Logger(PhoneService.name);

  /** Transfers ringing now: the phones and browsers rung (to stop the others once one takes it), and the deadline. */
  private readonly transfers = new Map<string, { legs: string[]; timer: NodeJS.Timeout }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: CustomerAccess,
    private readonly notifications: NotificationsService,
    private readonly numbers: PhoneNumbersService,
    @Inject(forwardRef(() => FreePbxService)) private readonly pbx: FreePbxService,
  ) {}

  private get onPbx(): boolean {
    return phoneProvider() === "freepbx";
  }

  /**
   * Whether CRM accounts ring without a phone number: their browser (Twilio, once calls in the browser are set up)
   * or their extension (FreePBX; the PBX rings only accounts that have one).
   */
  private clientsRing(): boolean {
    return this.onPbx || Boolean(browserVoiceConfig());
  }

  private url(path: string): string {
    return `${publicApiUrl()}/api/twilio/${path}`;
  }

  // ---- Settings ----

  async settings(): Promise<{ fallbackNumber: string | null; ringSeconds: number; recordCalls: boolean }> {
    const rows = await this.prisma.setting.findMany({ where: { key: { in: [FALLBACK_KEY, RING_KEY, RECORD_KEY] } } });
    const get = (key: string) => rows.find((row) => row.key === key)?.value;
    return { fallbackNumber: get(FALLBACK_KEY) || null, ringSeconds: Number(get(RING_KEY)) || 20, recordCalls: get(RECORD_KEY) === "true" };
  }

  /** The phone menu and voicemail settings (off until an administrator sets them up). */
  async menu(): Promise<PhoneMenu> {
    const row = await this.prisma.setting.findUnique({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: MENU_KEY } } });
    let saved: unknown = {};
    try {
      saved = row?.value ? JSON.parse(row.value) : {};
    } catch {
      saved = {};
    }
    const parsed = phoneMenuSchema.safeParse(saved);
    return parsed.success ? parsed.data : phoneMenuSchema.parse({});
  }

  /** FreePBX: the recordings callers hear (none chosen: Asterisk's own messages where there are some). */
  async prompts(): Promise<PhonePrompts> {
    const row = await this.prisma.setting.findUnique({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: PROMPTS_KEY } } });
    let saved: unknown = {};
    try {
      saved = row?.value ? JSON.parse(row.value) : {};
    } catch {
      saved = {};
    }
    const parsed = phonePromptsSchema.safeParse(saved);
    return parsed.success ? parsed.data : phonePromptsSchema.parse({});
  }

  async getSettings(): Promise<PhoneSettings> {
    const config = twilioConfig();
    const pbx = freepbxConfig();
    const numbers = await this.numbers.list();
    return {
      provider: phoneProvider(),
      configured: this.onPbx ? Boolean(pbx) : Boolean(config),
      pbx: this.onPbx ? { configured: Boolean(pbx), connected: this.pbx.connected, app: pbx?.app ?? "kouland-crm", browserCalls: Boolean(pbx?.wssUrl && pbx.sipDomain) } : null,
      prompts: await this.prompts(),
      numbers,
      companyNumber: this.onPbx ? (numbers.find((n) => n.isDefault)?.number ?? null) : (config?.phoneNumber ?? null),
      ...(await this.settings()),
      menu: await this.menu(),
      voiceUrl: this.url("voice"),
      smsUrl: this.url("sms"),
      statusUrl: this.url("status"),
      browserCalls: this.onPbx ? Boolean(pbx?.wssUrl && pbx.sipDomain) : Boolean(browserVoiceConfig()),
      browserVoiceUrl: this.url("client"),
    };
  }

  async updateSettings(input: z.output<typeof updatePhoneSettingsSchema>): Promise<PhoneSettings> {
    if (input.menu) {
      const ids = input.menu.options.flatMap((option) => (option.departmentId ? [option.departmentId] : []));
      const found = await this.prisma.department.count({ where: { id: { in: ids }, isActive: true } });
      if (found !== new Set(ids).size) throw new BadRequestException({ statusCode: 400, message: "A department of the menu no longer exists.", fieldErrors: { "menu.options": ["invalid"] } });
    }
    await this.prisma.$transaction([
      ...(input.menu ? [this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: MENU_KEY } }, create: { workspaceId: currentWorkspaceId(), key: MENU_KEY, value: JSON.stringify(input.menu) }, update: { value: JSON.stringify(input.menu) } })] : []),
      this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: FALLBACK_KEY } }, create: { workspaceId: currentWorkspaceId(), key: FALLBACK_KEY, value: input.fallbackNumber ?? "" }, update: { value: input.fallbackNumber ?? "" } }),
      this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: RING_KEY } }, create: { workspaceId: currentWorkspaceId(), key: RING_KEY, value: String(input.ringSeconds) }, update: { value: String(input.ringSeconds) } }),
      ...(input.prompts
        ? [this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: PROMPTS_KEY } }, create: { workspaceId: currentWorkspaceId(), key: PROMPTS_KEY, value: JSON.stringify(input.prompts) }, update: { value: JSON.stringify(input.prompts) } })]
        : []),
      ...(input.recordCalls !== undefined
        ? [this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: RECORD_KEY } }, create: { workspaceId: currentWorkspaceId(), key: RECORD_KEY, value: String(input.recordCalls) }, update: { value: String(input.recordCalls) } })]
        : []),
    ]);
    return this.getSettings();
  }

  // ---- Who looks after a customer ----

  /**
   * The employee who looks after this customer: an active account that can take a call (with a phone, or with
   * calls in the browser set up).
   */
  async ownerOf(customerId: string): Promise<{ id: string } | null> {
    const reachable: Prisma.UserWhereInput = this.onPbx
      ? { isActive: true, OR: [{ phone: { not: null } }, { sipExtension: { not: null } }] }
      : browserVoiceConfig()
        ? { isActive: true }
        : { isActive: true, phone: { not: null } };
    const opportunity = await this.prisma.opportunity.findFirst({
      where: { customerId, status: { notIn: ["WON", "LOST"] }, owner: reachable },
      orderBy: { updatedAt: "desc" },
      select: { ownerId: true },
    });
    if (opportunity?.ownerId) return { id: opportunity.ownerId };
    const call = await this.prisma.call.findFirst({
      where: { customerId, status: "COMPLETED", user: reachable },
      orderBy: { startedAt: "desc" },
      select: { userId: true },
    });
    return call?.userId ? { id: call.userId } : null;
  }

  /** People told about a missed call or a new SMS: the customer's employee, else those who can use the phone (EDIT). */
  private async recipients(ownerId: string | null): Promise<string[]> {
    return ownerId ? [ownerId] : this.notifications.peopleWithAccess("PHONE", "EDIT", null);
  }

  // ---- Incoming calls (Twilio webhooks) ----

  /**
   * What rings for an incoming call, step by step; everything in a step rings at once.
   *   1. The route's people: the customer's employee (phone and browser), the chosen department's members with
   *      phone access (their phones and browsers), or the chosen number.
   *   2. The default number, and the browsers of everyone who can use the phone (EDIT).
   */
  async steps(route: Route, ownerId: string | null): Promise<RingStep[]> {
    const { fallbackNumber } = await this.settings();
    const browser = this.clientsRing();
    const first = await this.firstStep(route, ownerId, browser);
    // A transferred call coming back rings only the person who transferred it, then voicemail.
    if (route.startsWith("u:")) return first && first.numbers.length + first.clients.length > 0 ? [first] : [];
    const rungClients = new Set(first?.clients ?? []);
    const rungNumbers = new Set(first?.numbers.map((n) => n.number) ?? []);
    const team = browser ? (await this.notifications.peopleWithAccess("PHONE", "EDIT", null)).filter((id) => !rungClients.has(id)) : [];
    const steps: RingStep[] = first ? [first] : [];
    steps.push({
      numbers: fallbackNumber && !rungNumbers.has(fallbackNumber) ? [{ number: fallbackNumber, userId: null }] : [],
      // <Dial> takes 10 phones and browsers at most.
      clients: team.slice(0, fallbackNumber ? 9 : 10),
    });
    return steps.filter((step) => step.numbers.length + step.clients.length > 0);
  }

  async firstStep(route: Route, ownerId: string | null, browser: boolean): Promise<RingStep | null> {
    if (route.startsWith("n:")) return { numbers: [{ number: route.slice(2), userId: null }], clients: [] };
    if (route.startsWith("u:")) {
      const person = await this.prisma.user.findFirst({ where: { id: route.slice(2), ...workspaceMembers() }, select: { id: true, phone: true } });
      if (!person) return null;
      return { numbers: person.phone ? [{ number: person.phone, userId: person.id }] : [], clients: browser ? [person.id] : [] };
    }
    if (route.startsWith("d:")) {
      const members = await this.prisma.user.findMany({
        where: {
          ...membersWithAccess("PHONE"),
          departments: { some: { departmentId: route.slice(2) } },
        },
        orderBy: { name: "asc" },
        select: { id: true, phone: true },
      });
      const numbers = members.flatMap((m) => (m.phone ? [{ number: m.phone, userId: m.id }] : []));
      const clients = browser ? members.map((m) => m.id) : [];
      // <Dial> takes 10 at most: phones first (they ring wherever the person is), then browsers.
      return { numbers: numbers.slice(0, 10), clients: clients.slice(0, Math.max(0, 10 - numbers.length)) };
    }
    if (!ownerId) return null;
    const owner = await this.prisma.user.findFirst({ where: { id: ownerId, ...workspaceMembers() }, select: { phone: true } });
    if (!owner) return null;
    return { numbers: owner.phone ? [{ number: owner.phone, userId: ownerId }] : [], clients: browser ? [ownerId] : [] };
  }

  /**
   * A call to one of the workspace's numbers starts. The number tells the platform: its only platform, or (several)
   * the caller's platform when the number recognises callers, else the caller chooses in the platform menu. A number
   * with no platform is the main line.
   */
  async incomingCall(params: TwilioParams): Promise<string> {
    const sid = params.CallSid ?? "";
    const from = params.From ?? "";
    const line = await this.numbers.line(params.To);
    const call = await this.openIncomingCall(sid, from, params.To ?? "", line);
    const { recordCalls } = await this.settings();
    // The recording notice comes first, before any menu or the ringing.
    if (line && line.platforms.length > 1 && !call.platformId) {
      const menu = await this.menu();
      return this.platformPrompt(call.id, line, menu.language, 0, recordCalls ? SPOKEN[menu.language].recorded : undefined);
    }
    return this.afterPlatform(call.id, call.userId, from, recordCalls);
  }

  /**
   * The incoming call's row (created once, with its customer, the employee who looks after them and the platform
   * when the number settles it). `sid`: Twilio's call id, or "pbx:<channel>" on FreePBX.
   */
  async openIncomingCall(sid: string, from: string, to: string, line: Line | null): Promise<{ id: string; userId: string | null; platformId: string | null }> {
    const existing = await this.prisma.call.findUnique({ where: { twilioSid: sid }, select: { id: true, userId: true, platformId: true } });
    if (existing) return existing;
    const customer = await findCustomerByPhone(this.prisma, from);
    const owner = customer ? await this.ownerOf(customer.id) : null;
    const platformId = await this.platformOfLine(line, customer?.id ?? null);
    const call = await this.prisma.call.create({
      data: {
        workspaceId: currentWorkspaceId(),
        twilioSid: sid,
        direction: "INBOUND",
        fromNumber: from,
        toNumber: to,
        customerId: customer?.id ?? null,
        userId: owner?.id ?? null,
        platformId,
      },
      select: { id: true, userId: true, platformId: true },
    });
    if (customer) await this.prisma.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId: customer.id, type: "CALL", callId: call.id, userId: owner?.id ?? null } });
    return call;
  }

  /** The platform a call to `line` is about, when the number settles it (one platform, or a caller it recognises). */
  async platformOfLine(line: Line | null, customerId: string | null): Promise<string | null> {
    if (!line || line.platforms.length === 0) return null;
    if (line.platforms.length === 1) return line.platforms[0]!.id;
    if (line.platformMode !== "RECOGNIZE" || !customerId) return null;
    const mine = new Set(await this.numbers.customerPlatforms(customerId));
    const matches = line.platforms.filter((p) => mine.has(p.id));
    return matches.length === 1 ? matches[0]!.id : null;
  }

  /** Once the platform is known: the department menu (when on), else ring. */
  private async afterPlatform(callId: string, ownerId: string | null, from: string, notice: boolean): Promise<string> {
    const menu = await this.menu();
    if (menu.enabled && menu.options.length > 0) return this.menuPrompt(callId, menu, 0, notice ? SPOKEN[menu.language].recorded : undefined);
    return this.ring(callId, ownerId, 0, from, OWNER_ROUTE, notice);
  }

  /** "For KoulandHost, press 1. …": the platforms of the number called, listening for one key. */
  private platformPrompt(callId: string, line: Line, language: MenuLanguage, attempt: number, before?: string): string {
    const words = SPOKEN[language];
    const prompt = [before, ...line.platforms.map((p, index) => words.option(p.name, String(index + 1)))].filter(Boolean).join(" ");
    const action = this.url(`voice/platform?call=${encodeURIComponent(callId)}&try=${attempt}`);
    return twimlMenu({ prompt, language, action, noInput: action });
  }

  /** The caller chose a platform (`Digits`), or none: ask once more, then go on without one. */
  async platformChoice(callId: string, attempt: number, params: TwilioParams): Promise<string> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { id: true, userId: true, fromNumber: true, toNumber: true } });
    if (!call) return TWIML_HANGUP;
    const line = await this.numbers.line(call.toNumber);
    const pressed = params.Digits ?? "";
    const chosen = line?.platforms[Number(pressed) - 1];
    if (chosen) {
      await this.prisma.call.update({ where: { id: call.id }, data: { platformId: chosen.id } });
      return this.afterPlatform(call.id, call.userId, call.fromNumber, false);
    }
    if (line && line.platforms.length > 1 && attempt < 1) {
      const { language } = await this.menu();
      return this.platformPrompt(call.id, line, language, attempt + 1, pressed ? SPOKEN[language].invalid : undefined);
    }
    return this.afterPlatform(call.id, call.userId, call.fromNumber, false);
  }

  /** The greeting and the options, listening for one key. */
  private menuPrompt(callId: string, menu: PhoneMenu, attempt: number, before?: string): string {
    const words = SPOKEN[menu.language];
    const prompt = [before, menu.greeting, ...menu.options.map((o) => words.option(o.label, o.digit))].filter(Boolean).join(" ");
    const action = this.url(`voice/menu?call=${encodeURIComponent(callId)}&try=${attempt}`);
    return twimlMenu({ prompt, language: menu.language, action, noInput: action });
  }

  /** The caller pressed a key (`Digits`), or none: ring the chosen department or number; else ask once more, then go on. */
  async menuChoice(callId: string, attempt: number, params: TwilioParams): Promise<string> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { id: true, userId: true, fromNumber: true } });
    if (!call) return TWIML_HANGUP;
    const menu = await this.menu();
    const pressed = params.Digits ?? "";
    const option = menu.options.find((o) => o.digit === pressed);
    if (option) return this.ring(call.id, call.userId, 0, call.fromNumber, option.departmentId ? `d:${option.departmentId}` : `n:${option.number}`);
    if (attempt < 1 && menu.enabled) return this.menuPrompt(call.id, menu, attempt + 1, pressed ? SPOKEN[menu.language].invalid : undefined);
    return this.ring(call.id, call.userId, 0, call.fromNumber, OWNER_ROUTE);
  }

  /** Rings a step of the route; `notice` reads the recording notice to the caller first. */
  private async ring(callId: string, ownerId: string | null, step: number, callerId: string, route: Route, notice = false): Promise<string> {
    const target = (await this.steps(route, ownerId))[step];
    if (!target) return this.noAnswer(callId);
    const { ringSeconds, recordCalls } = await this.settings();
    const language = notice ? (await this.menu()).language : "en";
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { customer: { select: { id: true, displayName: true } } } });
    const answered = (userId: string | null) => this.url(`voice/answered?call=${encodeURIComponent(callId)}&user=${encodeURIComponent(userId ?? "")}`);
    return twimlDialMany({
      numbers: target.numbers.map((n) => ({ number: n.number, url: answered(n.userId) })),
      clients: target.clients.map((userId) => ({
        identity: clientIdentity(userId),
        url: answered(userId),
        // Shown by the browser while it rings.
        parameters: { callId, from: callerId, customerId: call?.customer?.id ?? "", customerName: call?.customer?.displayName ?? "" },
      })),
      timeout: ringSeconds,
      callerId,
      action: this.url(`voice/dial?call=${encodeURIComponent(callId)}&step=${step}&route=${encodeURIComponent(route)}`),
      notice: notice ? { message: SPOKEN[language].recorded, language } : undefined,
      record: recordCalls ? this.recordingCallback(callId) : undefined,
    });
  }

  private recordingCallback(callId: string): string {
    return this.url(`voice/recording?call=${encodeURIComponent(callId)}`);
  }

  /** For a call placed from the CRM: what the customer hears when they answer, and where the recording goes. */
  private async outboundRecording(callId: string): Promise<{ answerUrl?: string; record?: string }> {
    const { recordCalls } = await this.settings();
    return recordCalls ? { answerUrl: this.url("voice/notice"), record: this.recordingCallback(callId) } : {};
  }

  /** "This call may be recorded", read to a customer called from the CRM when they answer. */
  async recordingNotice(): Promise<string> {
    const { language } = await this.menu();
    return twimlNotice(SPOKEN[language].recorded, language);
  }

  /** Twilio saved the recording of an answered call: keep it on the call. */
  async recordingSaved(callId: string, params: TwilioParams): Promise<void> {
    const seconds = Number(params.RecordingDuration) || 0;
    if (params.RecordingStatus !== "completed" || !params.RecordingUrl || seconds < 1) return;
    await this.prisma.call.updateMany({
      where: { id: callId, recordingUrl: null },
      data: { recordingSid: params.RecordingSid ?? null, recordingUrl: params.RecordingUrl, recordingSec: seconds },
    });
  }

  /** The recording's audio (MP3), fetched from Twilio for someone who can see the call. */
  async recordingAudio(user: AuthUser, id: string): Promise<Response> {
    const call = await this.prisma.call.findFirst({ where: { id, ...this.visibleCalls(user) }, select: { recordingUrl: true } });
    if (!call?.recordingUrl) throw notFound("Recording");
    return this.audio(call.recordingUrl);
  }

  /** One of the phones or browsers answered: the call is theirs (nobody's for the default number). */
  async incomingAnswered(callId: string, userId: string): Promise<string> {
    const user = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : null;
    await this.prisma.call.updateMany({ where: { id: callId }, data: { userId: user?.id ?? null } });
    await this.prisma.activity.updateMany({ where: { callId }, data: { userId: user?.id ?? null } });
    return TWIML_EMPTY;
  }

  /** The phone that was rung answered (or not): end the call or ring the next one. */
  async incomingDialResult(callId: string, step: number, route: Route, params: TwilioParams): Promise<string> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { id: true, userId: true, fromNumber: true, transferRoute: true } });
    if (!call) return TWIML_HANGUP;
    // The caller was put on hold for a transfer: this <Dial> ended because of it, and the caller is in the queue.
    if (call.transferRoute) return TWIML_EMPTY;
    if (params.DialCallStatus === "completed") {
      // Who answered was recorded when they did (incomingAnswered).
      await this.prisma.call.update({ where: { id: callId }, data: { status: "COMPLETED", durationSec: Number(params.DialCallDuration) || 0, endedAt: new Date() } });
      return TWIML_HANGUP;
    }
    // The caller hung up while it rang.
    if (params.DialCallStatus === "canceled") {
      await this.missed(callId);
      return TWIML_HANGUP;
    }
    return this.ring(callId, call.userId, step + 1, call.fromNumber, route || OWNER_ROUTE);
  }

  /**
   * Nobody answered. With voicemail on, the caller is invited to leave a message (the call is marked as offered
   * voicemail: `voicemailSec` 0 until a recording arrives); otherwise it is a missed call.
   */
  private async noAnswer(callId: string): Promise<string> {
    const menu = await this.menu();
    const words = SPOKEN[menu.language];
    if (!menu.voicemail) {
      await this.missed(callId);
      const workspace = await this.prisma.workspace.findUnique({ where: { id: currentWorkspaceId() }, select: { name: true } });
      return twimlSay(words.nobody(workspace?.name ?? ""), menu.language);
    }
    await this.prisma.call.update({ where: { id: callId }, data: { voicemailSec: 0 } });
    return twimlVoicemail({
      prompt: menu.voicemailPrompt || words.voicemail,
      language: menu.language,
      action: this.url(`voice/voicemail/done?call=${encodeURIComponent(callId)}`),
      recordingCallback: this.url(`voice/voicemail?call=${encodeURIComponent(callId)}`),
      maxSeconds: VOICEMAIL_MAX_SECONDS,
    });
  }

  /** The caller finished the message (pound key, silence or time limit) and is still on the line. */
  async voicemailDone(): Promise<string> {
    const menu = await this.menu();
    return twimlSay(SPOKEN[menu.language].thanks, menu.language);
  }

  /** Twilio saved the recording: keep it on the call and tell the people who would have answered. */
  async voicemailSaved(callId: string, params: TwilioParams): Promise<void> {
    const seconds = Number(params.RecordingDuration) || 0;
    if (params.RecordingStatus !== "completed" || !params.RecordingUrl || seconds < 1) return;
    await this.keepVoicemail(callId, params.RecordingUrl, params.RecordingSid ?? null, seconds);
  }

  /** A voicemail was left (Twilio's recording address, or "ari:<name>" on the PBX): keep it and tell people. */
  async keepVoicemail(callId: string, url: string, sid: string | null, seconds: number): Promise<void> {
    const { count } = await this.prisma.call.updateMany({
      where: { id: callId, voicemailUrl: null },
      data: { voicemailSid: sid, voicemailUrl: url, voicemailSec: seconds, status: "MISSED" },
    });
    if (count === 0) return;
    const call = await this.prisma.call.findUnique({
      where: { id: callId },
      select: { userId: true, fromNumber: true, endedAt: true, customer: { select: { id: true, displayName: true } } },
    });
    if (!call) return;
    if (!call.endedAt) await this.prisma.call.update({ where: { id: callId }, data: { endedAt: new Date() } });
    await this.notifications.notify({
      userIds: await this.recipients(call.userId),
      type: "VOICEMAIL",
      data: { from: call.fromNumber, name: call.customer?.displayName ?? null },
      link: call.customer ? `/admin/customers/${call.customer.id}` : "/admin/phone?filter=missed",
    });
  }

  /** A caller offered voicemail hung up: missed, unless their message arrives meanwhile (then it notifies instead). */
  async missedUnlessVoicemail(callId: string): Promise<void> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { voicemailUrl: true } });
    if (call && !call.voicemailUrl) await this.missed(callId);
  }

  /** The voicemail's audio (MP3), fetched from Twilio for someone who can see the call. */
  async voicemailAudio(user: AuthUser, id: string): Promise<Response> {
    const call = await this.prisma.call.findFirst({ where: { id, ...this.visibleCalls(user) }, select: { voicemailUrl: true } });
    if (!call?.voicemailUrl) throw notFound("Voicemail");
    return this.audio(call.voicemailUrl);
  }

  /** A recording kept by Twilio (its address) or by the PBX ("ari:<name>"). */
  private audio(url: string): Promise<Response> {
    if (url.startsWith("ari:")) return this.pbx.recordingFile(url.slice(4));
    return fetchRecording(requireTwilio(), url);
  }

  async missed(callId: string): Promise<void> {
    const call = await this.prisma.call.update({
      where: { id: callId },
      data: { status: "MISSED", endedAt: new Date() },
      select: { id: true, userId: true, fromNumber: true, customer: { select: { id: true, displayName: true } } },
    });
    await this.notifications.notify({
      userIds: await this.recipients(call.userId),
      type: "MISSED_CALL",
      data: { from: call.fromNumber, name: call.customer?.displayName ?? null },
      link: call.customer ? `/admin/customers/${call.customer.id}` : "/admin/phone?filter=missed",
    });
  }

  /** The caller hung up before anyone answered (Twilio's status callback for the call). */
  async callStatus(params: TwilioParams): Promise<void> {
    const call = await this.prisma.call.findUnique({
      where: { twilioSid: params.CallSid ?? "" },
      select: { id: true, status: true, direction: true, voicemailSec: true, transferById: true },
    });
    if (!call || call.status !== "RINGING") return;
    if (call.transferById) {
      // A transferred call: the caller already spoke with someone. It ends now, whether or not the transfer was taken.
      this.stopTransfer(call.id);
      await this.prisma.call.update({ where: { id: call.id }, data: { status: "COMPLETED", durationSec: Number(params.CallDuration) || null, endedAt: new Date(), transferRoute: null } });
      return;
    }
    if (call.direction === "INBOUND" && call.voicemailSec === 0) {
      // Offered voicemail: Twilio reports the recording shortly after the hang-up. Wait for it before saying "missed".
      await this.prisma.call.update({ where: { id: call.id }, data: { status: "MISSED", endedAt: new Date() } });
      setTimeout(() => void this.missedUnlessVoicemail(call.id).catch((error) => this.logger.warn(`Missed-call check failed: ${String(error)}`)), VOICEMAIL_WAIT_MS).unref();
      return;
    }
    if (call.direction === "INBOUND") return this.missed(call.id);
    // Outbound: the employee's own phone was not answered, so the customer was never called.
    await this.prisma.call.update({ where: { id: call.id }, data: { status: "FAILED", endedAt: new Date() } });
  }

  /**
   * The customer a call or SMS belongs to: the one chosen (which the account must be able to see), else the customer
   * with that number among those the account can see, else none (a number typed on the keypad).
   */
  async customerFor(user: AuthUser, customerId: string | null | undefined, to: string): Promise<string | null> {
    if (customerId) return (await this.access.visibleCustomer(user, customerId)).id;
    const match = await findCustomerByPhone(this.prisma, to);
    if (!match) return null;
    const visible = await this.prisma.customer.findFirst({ where: { id: match.id, ...customerScopeWhere(user) }, select: { id: true } });
    return visible?.id ?? null;
  }

  // ---- Click-to-call ----

  async startCall(user: AuthUser, input: z.output<typeof startCallSchema>): Promise<Call> {
    if (this.onPbx) return toCall(await this.pbx.startCall(user, input, false, CALL_SELECT));
    const config = requireTwilio();
    const customerId = await this.customerFor(user, input.customerId, input.to);
    const shown = await this.numbers.outgoing(await this.numbers.platformFor(customerId, input.platformId), config.phoneNumber);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true } });
    if (!me.phone) throw new BadRequestException({ statusCode: 400, message: "Add your phone number on your account page first: the CRM rings it, then connects the customer.", fieldErrors: { phone: ["myPhoneMissing"] } });

    const id = randomUUID();
    const { ringSeconds } = await this.settings();
    const twilio = await createCall(config, {
      to: me.phone,
      timeout: ringSeconds + 10,
      url: this.url(`outbound?call=${id}&to=${encodeURIComponent(input.to)}`),
      statusCallback: this.url("status"),
      // The employee's phone shows the business's number too.
      from: shown.number ?? undefined,
    });
    const row = await this.prisma.call.create({
      data: {
        workspaceId: currentWorkspaceId(),
        id,
        twilioSid: twilio.sid,
        direction: "OUTBOUND",
        fromNumber: shown.number ?? config.phoneNumber,
        toNumber: input.to,
        customerId,
        userId: user.id,
        platformId: shown.platformId,
      },
      select: CALL_SELECT,
    });
    if (customerId) await this.prisma.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId, type: "CALL", callId: id, userId: user.id } });
    return toCall(row);
  }

  // ---- Calls in the browser ----

  /** The signed-in person's browser phone: a token for the Voice SDK, their extension on the PBX, or disabled. */
  async browserPhone(user: AuthUser): Promise<BrowserPhone> {
    if (this.onPbx) return this.pbx.browserPhone(user);
    const config = browserVoiceConfig();
    if (!config) return { enabled: false, provider: "twilio", identity: null, token: null, expiresAt: null, sip: null };
    const now = Math.floor(Date.now() / 1000);
    const identity = clientIdentity(user.id);
    return { enabled: true, provider: "twilio", identity, token: voiceAccessToken(config, identity, TOKEN_TTL, now), expiresAt: new Date((now + TOKEN_TTL) * 1000).toISOString(), sip: null };
  }

  /** Step 1 of a call from the browser: the CRM records it, then the browser asks Twilio to place it (callFromBrowser). */
  async startBrowserCall(user: AuthUser, input: z.output<typeof startCallSchema>): Promise<Call> {
    // FreePBX: the PBX rings the person's extension (this browser answers it by itself), then calls the customer.
    if (this.onPbx) return toCall(await this.pbx.startCall(user, input, true, CALL_SELECT));
    const config = browserVoiceConfig();
    if (!config) throw new BadRequestException("Calls in the browser are not set up on the server.");
    const customerId = await this.customerFor(user, input.customerId, input.to);
    const shown = await this.numbers.outgoing(await this.numbers.platformFor(customerId, input.platformId), config.phoneNumber);
    const id = randomUUID();
    const row = await this.prisma.call.create({
      // Twilio's id is known once the browser's call reaches it. The number shown to the customer is kept here.
      data: {
        workspaceId: currentWorkspaceId(),
        id,
        twilioSid: `pending:${id}`,
        direction: "OUTBOUND",
        fromNumber: shown.number ?? config.phoneNumber,
        toNumber: input.to,
        customerId,
        userId: user.id,
        platformId: shown.platformId,
      },
      select: CALL_SELECT,
    });
    if (customerId) await this.prisma.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId, type: "CALL", callId: id, userId: user.id } });
    return toCall(row);
  }

  /**
   * Step 2, the TwiML App's voice address: Twilio asks what to do with the browser's call. Only a call the same
   * person recorded just before is placed, so a browser cannot dial any number it likes.
   */
  async callFromBrowser(params: TwilioParams): Promise<string> {
    requireTwilio();
    const identity = userIdFromClient(params.From);
    const call = params.callId
      ? await this.prisma.call.findUnique({ where: { id: params.callId }, select: { id: true, userId: true, twilioSid: true, fromNumber: true, toNumber: true, startedAt: true } })
      : null;
    const valid =
      call &&
      identity &&
      call.userId &&
      clientIdentity(call.userId) === `crm_${identity}` &&
      call.twilioSid === `pending:${call.id}` &&
      Date.now() - call.startedAt.getTime() < BROWSER_CALL_WINDOW_MS;
    if (!valid) {
      this.logger.warn(`Refused a call from the browser (${params.From ?? "?"}, call ${params.callId ?? "?"}).`);
      return twimlSay("This call cannot be placed.");
    }
    await this.prisma.call.update({ where: { id: call.id }, data: { twilioSid: params.CallSid || `pending:${call.id}` } });
    return twimlDial({
      number: call.toNumber,
      timeout: 30,
      callerId: call.fromNumber,
      action: this.url(`outbound/dial?call=${encodeURIComponent(call.id)}`),
      ...(await this.outboundRecording(call.id)),
    });
  }

  /** The employee answered their phone: connect the customer. */
  async outboundAnswered(callId: string, to: string): Promise<string> {
    const config = requireTwilio();
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { fromNumber: true } });
    return twimlDial({ number: to, timeout: 30, callerId: call?.fromNumber || config.phoneNumber, action: this.url(`outbound/dial?call=${encodeURIComponent(callId)}`), ...(await this.outboundRecording(callId)) });
  }

  async outboundDialResult(callId: string, params: TwilioParams): Promise<string> {
    const answered = params.DialCallStatus === "completed";
    await this.prisma.call.updateMany({
      where: { id: callId },
      data: { status: answered ? "COMPLETED" : params.DialCallStatus === "failed" ? "FAILED" : "MISSED", durationSec: answered ? Number(params.DialCallDuration) || 0 : null, endedAt: new Date() },
    });
    return TWIML_HANGUP;
  }

  // ---- Transfers (incoming calls) ----

  /** Who a call can be transferred to: departments with someone who can take calls, and the people who can. */
  async transferTargets(user: AuthUser): Promise<TransferTargets> {
    const canTakeCalls: Prisma.UserWhereInput = membersWithAccess("PHONE");
    const [departments, people] = await Promise.all([
      this.prisma.department.findMany({
        where: { isActive: true, members: { some: { user: canTakeCalls } } },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true },
      }),
      this.prisma.user.findMany({ where: { ...canTakeCalls, id: { not: user.id } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ]);
    return { departments, people };
  }

  /**
   * Transfers an incoming call the person is on: the caller hears "Please hold…" then music, while the department's
   * members (or the person) ring; the first to take it is connected to the caller. Nobody within the ring time: the
   * call rings the person who transferred it again, then voicemail.
   */
  async transfer(user: AuthUser, id: string, input: z.output<typeof transferCallSchema>): Promise<Call> {
    const call = await this.prisma.call.findFirst({
      where: { id, ...this.visibleCalls(user) },
      select: { id: true, twilioSid: true, direction: true, status: true, userId: true, fromNumber: true, toNumber: true, transferRoute: true, customer: { select: { id: true, displayName: true } } },
    });
    if (!call) throw notFound("Call");
    if (call.direction !== "INBOUND" || call.status !== "RINGING" || call.twilioSid.startsWith("pending:")) throw new BadRequestException("Only an incoming call in progress can be transferred.");
    if (call.userId !== user.id && user.role !== "ADMIN") throw new ForbiddenException("Only the person on the call can transfer it.");
    if (call.transferRoute) throw new BadRequestException("This call is already being transferred.");

    const route: Route = input.departmentId ? `d:${input.departmentId}` : `u:${input.userId}`;
    if (this.onPbx) {
      await this.pbx.transfer(user, call.id, route);
      return toCall(await this.prisma.call.findUniqueOrThrow({ where: { id: call.id }, select: CALL_SELECT }));
    }
    const config = requireTwilio();
    const browser = Boolean(browserVoiceConfig());
    const target = await this.firstStep(route, null, browser);
    // Not the person transferring: they are about to leave the call.
    const numbers = (target?.numbers ?? []).filter((n) => n.userId !== user.id);
    const clients = (target?.clients ?? []).filter((c) => c !== user.id);
    if (numbers.length + clients.length === 0) {
      throw new BadRequestException({ statusCode: 400, message: "Nobody there can take the call right now (no phone number, and calls in the browser are off).", fieldErrors: { target: ["nobody"] } });
    }

    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });
    await this.prisma.call.update({ where: { id: call.id }, data: { transferRoute: route, transferById: user.id, transferStartedAt: new Date(), transferTakenAt: null } });
    const { language } = await this.menu();
    const queue = this.queueName(call.id);
    try {
      // The caller leaves the conversation (which ends the person's side) and waits in the queue with music.
      await redirectCall(config, call.twilioSid, {
        twiml: twimlHold({
          message: SPOKEN[language].hold,
          language,
          queue,
          waitUrl: this.url(`voice/transfer/wait?call=${encodeURIComponent(call.id)}`),
          action: this.url(`voice/transfer/left?call=${encodeURIComponent(call.id)}`),
        }),
      });
    } catch (error) {
      await this.prisma.call.update({ where: { id: call.id }, data: { transferRoute: null, transferById: null, transferStartedAt: null } });
      throw error;
    }

    const { ringSeconds } = await this.settings();
    const answerUrl = (userId: string | null, phone: boolean) =>
      this.url(`voice/transfer/answer?call=${encodeURIComponent(call.id)}&user=${encodeURIComponent(userId ?? "")}${phone ? "&phone=1" : ""}`);
    const shown = new URLSearchParams({
      callId: call.id,
      from: call.fromNumber,
      customerId: call.customer?.id ?? "",
      customerName: call.customer?.displayName ?? "",
      transferredBy: me.name,
    }).toString();
    const legs = await Promise.all([
      // Phones see the business's number that was called.
      ...numbers.map((n) => createCall(config, { to: n.number, url: answerUrl(n.userId, true), timeout: ringSeconds, from: call.toNumber || undefined }).catch((e) => this.legFailed(e))),
      ...clients.map((userId) =>
        // The browser shows who calls from the parameters after "?"; ring without them if Twilio refuses them.
        createCall(config, { to: `client:${clientIdentity(userId)}?${shown}`, url: answerUrl(userId, false), timeout: ringSeconds })
          .catch(() => createCall(config, { to: `client:${clientIdentity(userId)}`, url: answerUrl(userId, false), timeout: ringSeconds }))
          .catch((e) => this.legFailed(e)),
      ),
    ]);
    const timer = setTimeout(() => void this.transferNotTaken(call.id).catch((e) => this.logger.warn(`Transfer fallback failed: ${String(e)}`)), ringSeconds * 1000 + TRANSFER_GRACE_MS);
    timer.unref();
    this.transfers.set(call.id, { legs: legs.flatMap((leg) => (leg ? [leg.sid] : [])), timer });
    return toCall(await this.prisma.call.findUniqueOrThrow({ where: { id: call.id }, select: CALL_SELECT }));
  }

  private legFailed(error: unknown): null {
    this.logger.warn(`Could not ring someone for a transfer: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }

  private queueName(callId: string): string {
    return `transfer_${callId}`;
  }

  /**
   * The waiting caller's music, asked again each time the track ends. Also a safety net: if the transfer's time is up
   * and nobody took it (the server restarted and lost its timer), the caller leaves the queue and the call comes back.
   */
  async holdMusic(callId: string): Promise<string> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { transferRoute: true, transferStartedAt: true } });
    if (!call?.transferRoute) return TWIML_LEAVE_QUEUE;
    const { ringSeconds } = await this.settings();
    const late = call.transferStartedAt && Date.now() - call.transferStartedAt.getTime() > ringSeconds * 1000 + TRANSFER_GRACE_MS * 6;
    if (late && !this.transfers.has(callId)) {
      await this.prisma.call.updateMany({ where: { id: callId, transferTakenAt: null }, data: { transferRoute: null } });
      return TWIML_LEAVE_QUEUE;
    }
    return twimlHoldMusic();
  }

  /** The caller left the queue: taken out by the safety net ("leave") rings the person back; otherwise the call ended. */
  async transferLeft(callId: string, params: TwilioParams): Promise<string> {
    if (params.QueueResult !== "leave") return TWIML_HANGUP;
    this.stopTransfer(callId);
    return this.transferBack(callId);
  }

  /** Someone answered a phone or browser rung for a transfer: a phone first confirms with 1, a browser takes it. */
  async transferAnswered(callId: string, userId: string, phone: boolean): Promise<string> {
    const call = await this.prisma.call.findUnique({
      where: { id: callId },
      select: { fromNumber: true, transferRoute: true, transferTakenAt: true, transferById: true, customer: { select: { displayName: true } } },
    });
    const { language } = await this.menu();
    if (!call?.transferRoute || call.transferTakenAt) return twimlSay(SPOKEN[language].transferTaken, language);
    if (!phone) return this.takeTransfer(callId, userId);
    const who = call.customer?.displayName ?? call.fromNumber.replace(/(\d)/g, "$1 ").trim();
    const by = call.transferById ? await this.prisma.user.findUnique({ where: { id: call.transferById }, select: { name: true } }) : null;
    return twimlConfirm({
      message: SPOKEN[language].transferOffer(who, by?.name ?? "a colleague"),
      language,
      action: this.url(`voice/transfer/take?call=${encodeURIComponent(callId)}&user=${encodeURIComponent(userId)}`),
    });
  }

  /** Takes the transferred call, unless someone else did first: the caller is connected, the others stop ringing. */
  async takeTransfer(callId: string, userId: string, digits?: string): Promise<string> {
    const { language } = await this.menu();
    if (digits !== undefined && digits !== "1") return TWIML_HANGUP;
    const person = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : null;
    const { count } = await this.prisma.call.updateMany({
      where: { id: callId, transferRoute: { not: null }, transferTakenAt: null },
      data: { transferTakenAt: new Date(), transferRoute: null, userId: person?.id ?? null },
    });
    if (count === 0) return twimlSay(SPOKEN[language].transferTaken, language);
    await this.prisma.activity.updateMany({ where: { callId }, data: { userId: person?.id ?? null } });
    this.stopTransfer(callId, true);
    const { recordCalls } = await this.settings();
    return twimlTakeFromQueue({ queue: this.queueName(callId), record: recordCalls ? this.recordingCallback(callId) : undefined });
  }

  /** Stops waiting: the deadline, and (once someone took the call) the phones and browsers still ringing. */
  private stopTransfer(callId: string, cancelLegs = true): void {
    const pending = this.transfers.get(callId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.transfers.delete(callId);
    const config = twilioConfig();
    if (!cancelLegs || !config) return;
    // The one who took it is in progress, so "canceled" does not touch them; the others stop ringing.
    for (const sid of pending.legs) void endCall(config, sid, "canceled").catch(() => undefined);
  }

  /** Nobody took the transferred call in time: it rings the person who transferred it again, then voicemail. */
  private async transferNotTaken(callId: string): Promise<void> {
    this.stopTransfer(callId);
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { twilioSid: true, transferRoute: true, transferTakenAt: true } });
    if (!call?.transferRoute || call.transferTakenAt) return;
    await this.prisma.call.update({ where: { id: callId }, data: { transferRoute: null } });
    await redirectCall(requireTwilio(), call.twilioSid, { url: this.url(`voice/transfer/back?call=${encodeURIComponent(callId)}`) });
  }

  /** The transferred call comes back to the person who transferred it (then voicemail). */
  async transferBack(callId: string): Promise<string> {
    const call = await this.prisma.call.findUnique({ where: { id: callId }, select: { id: true, fromNumber: true, transferById: true } });
    if (!call) return TWIML_HANGUP;
    if (!call.transferById) return this.noAnswer(call.id);
    return this.ring(call.id, null, 0, call.fromNumber, `u:${call.transferById}`);
  }

  // ---- Call log ----

  visibleCalls(user: AuthUser): Prisma.CallWhereInput {
    const scope = customerScopeWhere(user);
    // Calls from unknown numbers are shown to everyone with phone access, so someone can say who it was.
    return Object.keys(scope).length ? { OR: [{ customerId: null }, { customer: scope }] } : {};
  }

  async listCalls(user: AuthUser, query: z.output<typeof callListQuerySchema>) {
    const where: Prisma.CallWhereInput = {
      AND: [
        this.visibleCalls(user),
        query.customerId ? { customerId: query.customerId } : {},
        query.filter === "mine" ? { userId: user.id } : query.filter === "missed" ? { status: "MISSED" } : query.filter === "unknown" ? { customerId: null } : {},
        query.q ? { OR: [{ fromNumber: { contains: query.q } }, { toNumber: { contains: query.q } }, { notes: { contains: query.q, mode: "insensitive" } }] } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.call.findMany({ where, orderBy: { startedAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: CALL_SELECT }),
      this.prisma.call.count({ where }),
    ]);
    return { items: rows.map(toCall), total, page: query.page, pageSize: query.pageSize };
  }

  async updateCall(user: AuthUser, id: string, input: z.output<typeof updateCallSchema>): Promise<Call> {
    const call = await this.prisma.call.findFirst({ where: { id, ...this.visibleCalls(user) }, select: { id: true, userId: true, customerId: true } });
    if (!call) throw notFound("Call");
    const canEdit = levelAllows(user.access.PHONE, "EDIT");
    if (input.notes !== undefined && call.userId !== user.id && !canEdit) throw new ForbiddenException("Only the person on the call can write its notes.");
    if (input.customerId !== undefined) {
      if (!canEdit) throw new ForbiddenException("You do not have access to this.");
      if (input.customerId) await this.access.visibleCustomer(user, input.customerId);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.call.update({ where: { id }, data: { notes: input.notes, customerId: input.customerId } });
      if (input.customerId !== undefined && input.customerId !== call.customerId) {
        await tx.activity.deleteMany({ where: { callId: id } });
        if (input.customerId) await tx.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId: input.customerId, type: "CALL", callId: id, userId: call.userId } });
      }
    });
    return toCall(await this.prisma.call.findUniqueOrThrow({ where: { id }, select: CALL_SELECT }));
  }

  // ---- SMS ----

  async sendSms(user: AuthUser, input: z.output<typeof sendSmsSchema>): Promise<Sms> {
    const config = requireTwilioSms();
    const customerId = await this.customerFor(user, input.customerId, input.to);
    const shown = await this.numbers.outgoing(await this.numbers.platformFor(customerId, input.platformId), config.phoneNumber);
    const from = shown.number ?? config.phoneNumber;
    const twilio = await sendMessage(config, { to: input.to, body: input.body, statusCallback: this.url("sms/status"), from });
    const row = await this.prisma.$transaction(async (tx) => {
      const sms = await tx.smsMessage.create({
        data: {
          workspaceId: currentWorkspaceId(),
          twilioSid: twilio.sid,
          direction: "OUTBOUND",
          fromNumber: from,
          toNumber: input.to,
          body: input.body,
          status: twilio.status,
          customerId,
          userId: user.id,
          platformId: shown.platformId,
        },
        select: SMS_SELECT,
      });
      if (customerId) await tx.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId, type: "SMS_SENT", body: input.body, userId: user.id, data: { to: input.to } } });
      return sms;
    });
    return toSms(row);
  }

  async incomingSms(params: TwilioParams): Promise<string> {
    const sid = params.MessageSid ?? params.SmsSid ?? "";
    if (!sid || (await this.prisma.smsMessage.findUnique({ where: { twilioSid: sid }, select: { id: true } }))) return TWIML_EMPTY;
    const from = params.From ?? "";
    const body = (params.Body ?? "").slice(0, 1600);
    const customer = await findCustomerByPhone(this.prisma, from);
    // A text to a number of one platform (or of several, from a customer of exactly one of them) is about that platform.
    const platformId = await this.platformOfLine(await this.numbers.line(params.To), customer?.id ?? null);
    await this.prisma.$transaction(async (tx) => {
      await tx.smsMessage.create({
        data: { workspaceId: currentWorkspaceId(), twilioSid: sid, direction: "INBOUND", fromNumber: from, toNumber: params.To ?? "", body, status: "received", customerId: customer?.id ?? null, platformId },
      });
      if (customer) await tx.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId: customer.id, type: "SMS_RECEIVED", body, data: { from } } });
    });
    const owner = customer ? await this.ownerOf(customer.id) : null;
    await this.notifications.notify({
      userIds: await this.recipients(owner?.id ?? null),
      type: "NEW_SMS",
      data: { from, name: customer?.displayName ?? null, preview: body.slice(0, 80) },
      link: customer ? `/admin/customers/${customer.id}` : "/admin/phone?tab=sms",
    });
    // No automatic answer.
    return TWIML_EMPTY;
  }

  async smsStatus(params: TwilioParams): Promise<void> {
    const sid = params.MessageSid ?? params.SmsSid;
    if (sid && params.MessageStatus) await this.prisma.smsMessage.updateMany({ where: { twilioSid: sid }, data: { status: params.MessageStatus } });
  }

  async listSms(user: AuthUser, query: z.output<typeof smsListQuerySchema>) {
    const scope = customerScopeWhere(user);
    const where: Prisma.SmsMessageWhereInput = {
      AND: [
        Object.keys(scope).length ? { OR: [{ customerId: null }, { customer: scope }] } : {},
        query.customerId ? { customerId: query.customerId } : {},
        query.q ? { OR: [{ fromNumber: { contains: query.q } }, { toNumber: { contains: query.q } }, { body: { contains: query.q, mode: "insensitive" } }] } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.smsMessage.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: SMS_SELECT }),
      this.prisma.smsMessage.count({ where }),
    ]);
    return { items: rows.map(toSms), total, page: query.page, pageSize: query.pageSize };
  }
}

interface RingStep {
  numbers: Array<{ number: string; userId: string | null }>;
  /** CRM accounts whose browser rings. */
  clients: string[];
}
