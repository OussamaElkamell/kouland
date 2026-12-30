import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException, forwardRef, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { BrowserPhone, PhonePrompts, startCallSchema } from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../../auth/auth-user";
import { decryptSecret } from "../../common/secrets";
import { PrismaService } from "../../prisma/prisma.service";
import { currentWorkspaceId, runInWorkspace } from "../../workspace/context";
import { primaryWorkspaceId } from "../../workspace/resolve";
import { PhoneNumbersService, normalizeNumber } from "../phone-numbers.service";
import { PhoneService } from "../phone.service";
import { turnIceServers } from "./turn";
import { AriClient, extensionEndpoint, freepbxConfig, requireFreePbx, trunkEndpoint, type AriApi, type AriChannel, type AriEvent } from "./ari";

/** How long a caller has to press a key once a menu finished playing. */
const KEY_WAIT_MS = 6_000;
/** Longest voicemail, in seconds. */
const VOICEMAIL_MAX_SECONDS = 120;
/** A caller hung up while leaving a voicemail: how long to wait for Asterisk to finish the recording. */
const VOICEMAIL_FINISH_MS = 5_000;
/** How long the person who transferred a call waits, at most, past the ring time before it comes back to them. */
const TRANSFER_GRACE_MS = 5_000;

/** Asterisk's own English messages, used when no recording was chosen in the CRM. */
const ASTERISK_SOUNDS = {
  voicemail: "vm-intro",
  nobody: "vm-nobodyavail",
  hold: "pls-hold-while-try",
  thanks: "vm-goodbye",
  invalid: "option-is-invalid",
} as const;

/** "closing": a last message plays before the CRM hangs up; the call is already recorded as it ends. */
type Phase = "menu" | "ringing" | "talking" | "holding" | "voicemail" | "closing" | "ended";

/**
 * A call the CRM is running on the PBX.
 *   Incoming: `main` is the caller; legs are the phones and extensions rung; `other` is who answered.
 *   Outgoing: `main` is the employee's extension (or phone), `other` the customer.
 */
interface Session {
  callId: string;
  workspaceId: string;
  kind: "in" | "out";
  main: string;
  other: string | null;
  bridge: string | null;
  /** Ringing now: channel → the account it rings (null: a fixed number). */
  legs: Map<string, string | null>;
  timer: NodeJS.Timeout | null;
  phase: Phase;
  route: string;
  step: number;
  ownerId: string | null;
  /** The caller's number (in) or the customer's (out). */
  from: string;
  /** The business number called (in) or shown (out). */
  business: string;
  customer: { id: string; name: string } | null;
  answeredAt: number | null;
  mainAnswered: boolean;
  recording: { name: string; startedAt: number } | null;
  voicemail: { name: string; startedAt: number; saved: boolean } | null;
  waiter: { resolve: (digit: string | null) => void; playback: string | null; digits: boolean; timer: NodeJS.Timeout | null } | null;
  /** The person who transferred the call, while it is being transferred. */
  transferBy: { id: string; name: string } | null;
  holdPlayback: string | null;
}

interface Endpoint {
  endpoint: string;
  userId: string | null;
  /** An outside number, through the trunk. */
  external: boolean;
}

const sound = (name: string) => `sound:${name}`;

/**
 * FreePBX (PHONE_PROVIDER=freepbx): the CRM runs the calls through Asterisk's REST Interface, with the same
 * behaviour as with Twilio. Incoming calls are handed to the CRM by the dialplan (Stasis app); the CRM plays the
 * platform and department menus (FreePBX System Recordings), rings the customer's employee (extension and phone),
 * then the default number and the team, then voicemail. Click-to-call rings the employee's extension (or the CRM in
 * their browser, which answers by itself) and then the customer through the trunk. Transfers put the caller on hold
 * music while the department or person rings. Recordings and voicemails stay on the PBX and are streamed to the CRM.
 *
 * The calls in progress are held in memory: if the API restarts during a call, that call is left to the PBX.
 */
@Injectable()
export class FreePbxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("FreePBX");
  private ari: AriApi | null = null;
  private readonly sessions = new Map<string, Session>();
  private readonly channels = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: PhoneNumbersService,
    @Inject(forwardRef(() => PhoneService)) private readonly phone: PhoneService,
  ) {}

  onModuleInit(): void {
    const config = freepbxConfig();
    if (!config) return;
    const client = new AriClient(config);
    this.attach(client);
    client.connect();
  }

  onModuleDestroy(): void {
    this.ari?.close();
    for (const session of this.sessions.values()) this.clearTimers(session);
  }

  /** Uses this ARI client (the real one, or a stand-in in tests). */
  attach(client: AriApi): void {
    this.ari = client;
    client.on("event", (event: AriEvent) => {
      void this.handle(event).catch((error) => this.logger.warn(`ARI ${event.type} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`));
    });
  }

  get connected(): boolean {
    return Boolean(this.ari?.connected);
  }

  private get client(): AriApi {
    if (!this.ari?.connected) throw new ServiceUnavailableException("The CRM is not connected to the FreePBX server right now.");
    return this.ari;
  }

  /** A stored recording's audio, for someone who can see the call. */
  recordingFile(name: string): Promise<Response> {
    if (!this.ari) throw new ServiceUnavailableException("The phone is not set up on the server (FreePBX).");
    return this.ari.recordingFile(name);
  }

  /** Runs `fn` in the call's workspace. */
  private inWorkspace<T>(session: Session, fn: () => Promise<T>): Promise<T> {
    return runInWorkspace(session.workspaceId, fn);
  }

  // ---- Events ----

  private async handle(event: AriEvent): Promise<void> {
    const channel = event.channel;
    switch (event.type) {
      case "StasisStart": {
        if (!channel) return;
        const [kind, value] = event.args ?? [];
        if (kind === "in") return this.incoming(channel, value || channel.dialplan?.exten || "");
        if (kind === "leg" && value) return this.legAnswered(value, channel);
        if (kind === "agent" && value) return this.agentAnswered(value, channel);
        if (kind === "customer" && value) return this.customerAnswered(value, channel);
        await this.ari?.hangup(channel.id);
        return;
      }
      case "ChannelDtmfReceived": {
        const session = channel && this.sessionOf(channel.id);
        if (channel && session?.waiter?.digits && channel.id === session.main && event.digit) this.resolveWaiter(session, event.digit);
        return;
      }
      case "PlaybackFinished": {
        const id = event.playback?.id;
        if (!id) return;
        for (const session of this.sessions.values()) {
          if (session.waiter?.playback === id) this.playbackDone(session);
          if (session.holdPlayback === id) {
            session.holdPlayback = null;
            if (session.phase === "holding" && session.bridge) await this.ari?.bridgeMoh(session.bridge);
          }
        }
        return;
      }
      case "RecordingFinished":
      case "RecordingFailed": {
        const name = event.recording?.name;
        if (!name) return;
        for (const session of this.sessions.values()) {
          if (session.voicemail?.name === name) await this.voicemailRecorded(session, event.type === "RecordingFinished" ? event.recording?.duration : 0);
        }
        return;
      }
      case "StasisEnd":
      case "ChannelDestroyed":
        if (channel) await this.gone(channel.id);
        return;
      default:
        return;
    }
  }

  private sessionOf(channelId: string): Session | undefined {
    const callId = this.channels.get(channelId);
    return callId ? this.sessions.get(callId) : undefined;
  }

  private track(session: Session, channelId: string): void {
    this.channels.set(channelId, session.callId);
  }

  // ---- Playing and listening ----

  /**
   * Plays recordings to the caller. With `digits`, answers with the key pressed (during or up to 6 s after), "" for
   * none; without, once it finished. Null: the caller hung up.
   */
  private async play(session: Session, media: string[], digits: boolean): Promise<string | null> {
    if (session.phase === "ended") return null;
    if (media.length === 0) return "";
    const ari = this.client;
    const result = new Promise<string | null>((resolve) => {
      session.waiter = { resolve, playback: null, digits, timer: null };
    });
    try {
      const playback = await ari.play(session.main, media);
      if (session.waiter) session.waiter.playback = playback;
    } catch (error) {
      this.logger.warn(`Could not play ${media.join(", ")}: ${String(error)}`);
      this.resolveWaiter(session, "");
    }
    return result;
  }

  private playbackDone(session: Session): void {
    const waiter = session.waiter;
    if (!waiter) return;
    if (!waiter.digits) return this.resolveWaiter(session, "");
    waiter.timer = setTimeout(() => this.resolveWaiter(session, ""), KEY_WAIT_MS);
    waiter.timer.unref?.();
  }

  private resolveWaiter(session: Session, digit: string | null): void {
    const waiter = session.waiter;
    if (!waiter) return;
    session.waiter = null;
    if (waiter.timer) clearTimeout(waiter.timer);
    // A key pressed during the message stops it.
    if (digit && waiter.playback) void this.ari?.stopPlayback(waiter.playback);
    waiter.resolve(digit);
  }

  private clearTimers(session: Session): void {
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    this.resolveWaiter(session, null);
  }

  // ---- Incoming calls ----

  /** The dialplan handed a call to the CRM: `did` is the business number called. */
  private async incoming(channel: AriChannel, did: string): Promise<void> {
    const ari = this.client;
    const workspaceId = (await this.numbers.workspaceOfNumber(did)) ?? (await primaryWorkspaceId(this.prisma));
    const from = normalizeNumber(channel.caller?.number ?? "") || channel.caller?.number || "";
    await runInWorkspace(workspaceId, async () => {
      const line = await this.numbers.line(did);
      const call = await this.phone.openIncomingCall(`pbx:${channel.id}`, from, line?.number ?? normalizeNumber(did), line);
      const row = await this.prisma.call.findUniqueOrThrow({ where: { id: call.id }, select: { customer: { select: { id: true, displayName: true } } } });
      const session: Session = {
        callId: call.id,
        workspaceId,
        kind: "in",
        main: channel.id,
        other: null,
        bridge: null,
        legs: new Map(),
        timer: null,
        phase: "menu",
        route: "owner",
        step: 0,
        ownerId: call.userId,
        from,
        business: line?.number ?? normalizeNumber(did),
        customer: row.customer ? { id: row.customer.id, name: row.customer.displayName } : null,
        answeredAt: null,
        mainAnswered: true,
        recording: null,
        voicemail: null,
        waiter: null,
        transferBy: null,
        holdPlayback: null,
      };
      this.sessions.set(call.id, session);
      this.track(session, channel.id);
      await ari.answer(channel.id);

      const [{ recordCalls }, prompts, menu] = await Promise.all([this.phone.settings(), this.phone.prompts(), this.phone.menu()]);
      if (recordCalls && prompts.recorded && (await this.play(session, [sound(prompts.recorded)], false)) === null) return;

      // Several platforms on the number, and the caller not recognised: they choose.
      let platformId = call.platformId;
      if (line && line.platforms.length > 1 && !platformId && line.platformPrompt) {
        for (let attempt = 0; attempt < 2 && !platformId; attempt++) {
          const pressed = await this.play(session, [...(attempt > 0 ? [this.invalid(prompts)] : []), sound(line.platformPrompt)], true);
          if (pressed === null) return;
          const chosen = line.platforms[Number(pressed) - 1];
          if (chosen) {
            platformId = chosen.id;
            await this.prisma.call.update({ where: { id: call.id }, data: { platformId } });
          } else if (!pressed) break;
        }
      }

      // The department menu: needs its recording.
      if (menu.enabled && menu.options.length > 0 && prompts.menu) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const pressed = await this.play(session, [...(attempt > 0 ? [this.invalid(prompts)] : []), sound(prompts.menu)], true);
          if (pressed === null) return;
          const option = menu.options.find((o) => o.digit === pressed);
          if (option) {
            session.route = option.departmentId ? `d:${option.departmentId}` : `n:${option.number}`;
            break;
          }
          if (!pressed) break;
        }
      }
      await this.ringStep(session, 0);
    });
  }

  private invalid(prompts: PhonePrompts): string {
    return sound(prompts.invalid ?? ASTERISK_SOUNDS.invalid);
  }

  /** The phones and extensions of a ring step (accounts without an extension ring only on their phone). */
  private async endpointsOf(step: { numbers: Array<{ number: string; userId: string | null }>; clients: string[] }, exclude?: string): Promise<Endpoint[]> {
    const config = requireFreePbx();
    const users = step.clients.length
      ? await this.prisma.user.findMany({ where: { id: { in: step.clients }, sipExtension: { not: null } }, select: { id: true, sipExtension: true } })
      : [];
    const endpoints: Endpoint[] = [
      ...users.filter((u) => u.id !== exclude).map((u) => ({ endpoint: extensionEndpoint(config, u.sipExtension!), userId: u.id, external: false })),
      ...step.numbers.filter((n) => !exclude || n.userId !== exclude).map((n) => ({ endpoint: trunkEndpoint(config, n.number), userId: n.userId, external: true })),
    ];
    // One ring per endpoint.
    return endpoints.filter((e, index) => endpoints.findIndex((other) => other.endpoint === e.endpoint) === index);
  }

  /** Rings the step of the session's route; nothing left: voicemail or "nobody can take your call". */
  private async ringStep(session: Session, step: number): Promise<void> {
    if (session.phase === "ended") return;
    const steps = await this.phone.steps(session.route, session.ownerId);
    const target = steps[step];
    if (!target) return this.noAnswer(session);
    const endpoints = await this.endpointsOf(target);
    if (endpoints.length === 0) return this.ringStep(session, step + 1);
    if (session.phase !== "holding") {
      session.phase = "ringing";
      await this.ari?.ring(session.main).catch(() => undefined);
    }
    session.step = step;
    const { ringSeconds } = await this.phone.settings();
    await this.ringLegs(session, endpoints, ringSeconds, {});
    if (session.legs.size === 0) return this.ringStep(session, step + 1);
    session.timer = setTimeout(() => void this.inWorkspace(session, () => this.stepTimedOut(session, step)).catch((e) => this.logger.warn(String(e))), ringSeconds * 1000 + 1000);
    session.timer.unref?.();
  }

  private async ringLegs(session: Session, endpoints: Endpoint[], ringSeconds: number, headers: Record<string, string>): Promise<void> {
    const ari = this.client;
    const name = session.customer?.name ?? session.from;
    await Promise.all(
      endpoints.map(async (target) => {
        const channelId = `kc-${randomUUID()}`;
        session.legs.set(channelId, target.userId);
        this.track(session, channelId);
        try {
          await ari.originate({
            endpoint: target.endpoint,
            channelId,
            appArgs: ["leg", session.callId],
            // Outside phones show the business number called (the trunk only lets its own numbers through).
            callerId: target.external ? `"${name}" <${session.business}>` : `"${name}" <${session.from}>`,
            timeout: ringSeconds,
            variables: target.external
              ? undefined
              : {
                  "PJSIP_HEADER(add,X-Kouland-Call)": session.callId,
                  "PJSIP_HEADER(add,X-Kouland-From)": session.from,
                  ...(session.customer ? { "PJSIP_HEADER(add,X-Kouland-Customer)": session.customer.id, "PJSIP_HEADER(add,X-Kouland-Name)": encodeURIComponent(session.customer.name) } : {}),
                  ...headers,
                },
          });
        } catch (error) {
          this.logger.warn(`Could not ring ${target.endpoint}: ${error instanceof Error ? error.message : String(error)}`);
          session.legs.delete(channelId);
          this.channels.delete(channelId);
        }
      }),
    );
  }

  /** Stops the phones still ringing. */
  private stopLegs(session: Session, keep?: string): void {
    const legs = [...session.legs.keys()].filter((id) => id !== keep);
    session.legs.clear();
    for (const id of legs) {
      this.channels.delete(id);
      void this.ari?.hangup(id);
    }
  }

  private async stepTimedOut(session: Session, step: number): Promise<void> {
    session.timer = null;
    // "holding": a transferred call ringing back the person who transferred it.
    if ((session.phase !== "ringing" && session.phase !== "holding") || session.step !== step) return;
    this.stopLegs(session);
    await this.ringStep(session, step + 1);
  }

  /** One of the phones or extensions answered: it takes the call, the others stop ringing. */
  private async legAnswered(callId: string, channel: AriChannel): Promise<void> {
    const session = this.sessions.get(callId);
    if (!session || !session.legs.has(channel.id) || (session.phase !== "ringing" && session.phase !== "holding")) {
      this.channels.delete(channel.id);
      await this.ari?.hangup(channel.id);
      return;
    }
    const ari = this.client;
    const userId = session.legs.get(channel.id) ?? null;
    session.legs.delete(channel.id);
    this.stopLegs(session);
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    await this.inWorkspace(session, async () => {
      if (session.phase === "holding") {
        const person = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }) : null;
        await this.prisma.call.updateMany({ where: { id: callId, transferTakenAt: null }, data: { transferTakenAt: new Date(), transferRoute: null, userId: person?.id ?? null } });
        await this.prisma.activity.updateMany({ where: { callId }, data: { userId: person?.id ?? null } });
        session.transferBy = null;
      } else {
        await this.phone.incomingAnswered(callId, userId ?? "");
      }
    });
    await ari.ringStop(session.main);
    if (session.holdPlayback) await ari.stopPlayback(session.holdPlayback);
    session.holdPlayback = null;
    session.other = channel.id;
    session.phase = "talking";
    session.answeredAt ??= Date.now();
    if (!session.bridge) {
      session.bridge = `kb-${session.callId}`;
      await ari.createBridge(session.bridge);
    } else {
      await ari.stopBridgeMoh(session.bridge);
    }
    await ari.addToBridge(session.bridge, [session.main, channel.id]);
    await this.startRecording(session);
  }

  private async startRecording(session: Session): Promise<void> {
    if (session.recording || !session.bridge) return;
    const { recordCalls } = await this.inWorkspace(session, () => this.phone.settings());
    if (!recordCalls) return;
    const name = `kouland-${session.callId}`;
    try {
      await this.client.recordBridge(session.bridge, name);
      session.recording = { name, startedAt: Date.now() };
    } catch (error) {
      this.logger.warn(`Could not record call ${session.callId}: ${String(error)}`);
    }
  }

  /** Nobody answered: voicemail (when on), else "nobody can take your call" and a missed call. */
  private async noAnswer(session: Session): Promise<void> {
    const ari = this.client;
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    await ari.ringStop(session.main);
    if (session.bridge) {
      // A transferred call nobody took back: the caller leaves the conversation's bridge.
      await ari.stopBridgeMoh(session.bridge);
      await ari.removeFromBridge(session.bridge, session.main);
    }
    const [menu, prompts] = await Promise.all([this.phone.menu(), this.phone.prompts()]);
    await this.keepRecording(session);
    if (!menu.voicemail) {
      // Missed now: the caller hanging up during the message changes nothing.
      session.phase = "closing";
      await this.phone.missed(session.callId);
      const played = await this.play(session, [sound(prompts.nobody ?? ASTERISK_SOUNDS.nobody)], false);
      session.phase = "ended";
      if (played !== null) await ari.hangup(session.main);
      return;
    }
    session.phase = "voicemail";
    await this.prisma.call.update({ where: { id: session.callId }, data: { voicemailSec: 0 } });
    if ((await this.play(session, [sound(prompts.voicemail ?? ASTERISK_SOUNDS.voicemail)], false)) === null) return;
    const name = `kouland-vm-${session.callId}`;
    session.voicemail = { name, startedAt: Date.now(), saved: false };
    try {
      await ari.recordChannel(session.main, name, VOICEMAIL_MAX_SECONDS);
    } catch (error) {
      this.logger.warn(`Could not record a voicemail: ${String(error)}`);
      session.voicemail = null;
      await this.phone.missed(session.callId);
      session.phase = "ended";
      await ari.hangup(session.main);
    }
  }

  /** The voicemail recording ended (pound key, silence, time limit or hang-up): keep it, thank the caller. */
  private async voicemailRecorded(session: Session, duration: number | undefined): Promise<void> {
    const voicemail = session.voicemail;
    if (!voicemail || voicemail.saved) return;
    voicemail.saved = true;
    const seconds = duration ?? Math.round((Date.now() - voicemail.startedAt) / 1000);
    await this.inWorkspace(session, async () => {
      if (seconds >= 1) await this.phone.keepVoicemail(session.callId, `ari:${voicemail.name}`, null, seconds);
      else await this.phone.missed(session.callId);
    });
    if (session.phase === "voicemail" && this.channels.get(session.main) === session.callId) {
      const prompts = await this.inWorkspace(session, () => this.phone.prompts());
      session.phase = "closing";
      const played = await this.play(session, [sound(prompts.thanks ?? ASTERISK_SOUNDS.thanks)], false);
      if (played !== null) await this.ari?.hangup(session.main);
    }
    this.finish(session);
  }

  // ---- A channel hung up ----

  private async gone(channelId: string): Promise<void> {
    const session = this.sessionOf(channelId);
    this.channels.delete(channelId);
    if (!session) return;
    await this.inWorkspace(session, async () => {
      if (session.legs.has(channelId)) {
        // A phone rung that did not answer, or refused.
        session.legs.delete(channelId);
        if (session.legs.size > 0) return;
        if (session.phase === "ringing") {
          if (session.timer) clearTimeout(session.timer);
          session.timer = null;
          return this.ringStep(session, session.step + 1);
        }
        if (session.phase === "holding") return this.transferNotTaken(session);
        return;
      }
      if (channelId === session.main) return this.mainGone(session);
      if (channelId === session.other) return this.otherGone(session);
    });
  }

  /** The caller (incoming) or the employee (outgoing) hung up. */
  private async mainGone(session: Session): Promise<void> {
    const phase = session.phase;
    this.clearTimers(session);
    this.stopLegs(session);
    if (session.other) {
      this.channels.delete(session.other);
      await this.ari?.hangup(session.other);
    }
    if (session.kind === "out") {
      if (phase === "talking") await this.complete(session);
      else if (phase !== "ended") await this.prisma.call.updateMany({ where: { id: session.callId }, data: { status: session.mainAnswered ? "MISSED" : "FAILED", endedAt: new Date() } });
      return this.finish(session);
    }
    if (phase === "talking" || (phase === "holding" && session.answeredAt)) {
      await this.complete(session);
      return this.finish(session);
    }
    if (phase === "voicemail") {
      // Asterisk reports the recording as the call ends: wait for it before calling it missed.
      session.phase = "ended";
      if (!session.voicemail) {
        await this.phone.missed(session.callId);
        return this.finish(session);
      }
      const timer = setTimeout(() => void this.inWorkspace(session, () => this.voicemailRecorded(session, undefined)).catch((e) => this.logger.warn(String(e))), VOICEMAIL_FINISH_MS);
      timer.unref?.();
      return;
    }
    if (phase === "menu" || phase === "ringing") await this.phone.missed(session.callId);
    this.finish(session);
  }

  /** Who answered (incoming) or the customer (outgoing) hung up. */
  private async otherGone(session: Session): Promise<void> {
    session.other = null;
    if (session.phase === "holding") return; // The person who transferred the call left it.
    if (session.kind === "out" && session.phase !== "talking") {
      // The customer did not answer.
      session.phase = "ended";
      await this.prisma.call.updateMany({ where: { id: session.callId }, data: { status: "MISSED", endedAt: new Date() } });
      await this.ari?.hangup(session.main);
      return;
    }
    if (session.phase === "talking") {
      await this.complete(session);
      session.phase = "ended";
      await this.ari?.hangup(session.main);
    }
  }

  /** An answered call ended: its length and recording. */
  private async complete(session: Session): Promise<void> {
    if (session.phase === "ended" && !session.answeredAt) return;
    const now = Date.now();
    await this.prisma.call.updateMany({
      where: { id: session.callId, endedAt: null },
      data: { status: "COMPLETED", durationSec: session.answeredAt ? Math.round((now - session.answeredAt) / 1000) : 0, endedAt: new Date(), transferRoute: null },
    });
    await this.keepRecording(session);
    session.phase = "ended";
  }

  /** The conversation's recording, once it is over (also before voicemail, for a transfer nobody took). */
  private async keepRecording(session: Session): Promise<void> {
    const recording = session.recording;
    if (!recording) return;
    session.recording = null;
    const seconds = Math.round((Date.now() - recording.startedAt) / 1000);
    if (seconds < 1) return;
    await this.prisma.call.updateMany({ where: { id: session.callId, recordingUrl: null }, data: { recordingUrl: `ari:${recording.name}`, recordingSec: seconds } });
  }

  private finish(session: Session): void {
    session.phase = "ended";
    this.clearTimers(session);
    for (const [channel, callId] of this.channels) if (callId === session.callId) this.channels.delete(channel);
    if (session.bridge) void this.ari?.destroyBridge(session.bridge);
    this.sessions.delete(session.callId);
  }

  // ---- Click-to-call ----

  /**
   * Rings the employee's extension (in the browser: the CRM there answers it by itself), else their phone, then
   * calls the customer with the business number shown.
   */
  async startCall<S extends Prisma.CallSelect>(user: AuthUser, input: z.output<typeof startCallSchema>, browser: boolean, select: S): Promise<Prisma.CallGetPayload<{ select: S }>> {
    const config = requireFreePbx();
    const ari = this.client;
    const customerId = await this.phone.customerFor(user, input.customerId, input.to);
    const shown = await this.numbers.outgoing(await this.numbers.platformFor(customerId, input.platformId), null);
    if (!shown.number) {
      throw new BadRequestException({ statusCode: 400, message: "Add a phone number to this workspace first (Settings → Phone): customers see it when you call.", fieldErrors: { to: ["noNumber"] } });
    }
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true, sipExtension: true } });
    if (browser && !me.sipExtension) throw new BadRequestException({ statusCode: 400, message: "Your account has no extension: ask an administrator to set it.", fieldErrors: { to: ["noExtension"] } });
    if (!me.sipExtension && !me.phone) {
      throw new BadRequestException({ statusCode: 400, message: "Add your phone number on your account page first (or ask for an extension): the CRM rings it, then connects the customer.", fieldErrors: { phone: ["myPhoneMissing"] } });
    }
    const customer = customerId ? await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, displayName: true } }) : null;
    const id = randomUUID();
    const channelId = `kc-${randomUUID()}`;
    const row = await this.prisma.call.create({
      data: { workspaceId: currentWorkspaceId(), id, twilioSid: `pbx:${channelId}`, direction: "OUTBOUND", fromNumber: shown.number, toNumber: input.to, customerId, userId: user.id, platformId: shown.platformId },
      select,
    });
    if (customerId) await this.prisma.activity.create({ data: { workspaceId: currentWorkspaceId(), customerId, type: "CALL", callId: id, userId: user.id } });

    const session: Session = {
      callId: id,
      workspaceId: currentWorkspaceId(),
      kind: "out",
      main: channelId,
      other: null,
      bridge: null,
      legs: new Map(),
      timer: null,
      phase: "ringing",
      route: "owner",
      step: 0,
      ownerId: user.id,
      from: input.to,
      business: shown.number,
      customer: customer ? { id: customer.id, name: customer.displayName } : null,
      answeredAt: null,
      mainAnswered: false,
      recording: null,
      voicemail: null,
      waiter: null,
      transferBy: null,
      holdPlayback: null,
    };
    this.sessions.set(id, session);
    this.track(session, channelId);
    const { ringSeconds } = await this.phone.settings();
    const label = customer?.displayName ?? input.to;
    try {
      await ari.originate({
        endpoint: me.sipExtension ? extensionEndpoint(config, me.sipExtension) : trunkEndpoint(config, me.phone!),
        channelId,
        appArgs: ["agent", id],
        // An extension shows who is being called; the employee's own phone shows the business number.
        callerId: me.sipExtension ? `"${label}" <${input.to}>` : shown.number,
        timeout: ringSeconds + 10,
        variables: me.sipExtension ? { "PJSIP_HEADER(add,X-Kouland-Call)": id, "PJSIP_HEADER(add,X-Kouland-Outgoing)": "1" } : undefined,
      });
    } catch (error) {
      this.finish(session);
      await this.prisma.call.update({ where: { id }, data: { status: "FAILED", endedAt: new Date() } });
      throw error;
    }
    return row;
  }

  /** The employee answered: call the customer. */
  private async agentAnswered(callId: string, channel: AriChannel): Promise<void> {
    const session = this.sessions.get(callId);
    if (!session || session.kind !== "out" || channel.id !== session.main) {
      await this.ari?.hangup(channel.id);
      return;
    }
    const config = requireFreePbx();
    const ari = this.client;
    session.mainAnswered = true;
    const customerChannel = `kc-${randomUUID()}`;
    session.other = customerChannel;
    this.track(session, customerChannel);
    await ari.ring(session.main).catch(() => undefined);
    try {
      await ari.originate({ endpoint: trunkEndpoint(config, session.from), channelId: customerChannel, appArgs: ["customer", callId], callerId: session.business, timeout: 30 });
    } catch (error) {
      this.logger.warn(`Could not call ${session.from}: ${String(error)}`);
      session.phase = "ended";
      await this.inWorkspace(session, () => this.prisma.call.updateMany({ where: { id: callId }, data: { status: "FAILED", endedAt: new Date() } }));
      await ari.hangup(session.main);
    }
  }

  /** The customer answered: connect them (they hear the recording notice first, when calls are recorded). */
  private async customerAnswered(callId: string, channel: AriChannel): Promise<void> {
    const session = this.sessions.get(callId);
    if (!session || channel.id !== session.other) {
      await this.ari?.hangup(channel.id);
      return;
    }
    const ari = this.client;
    await ari.ringStop(session.main);
    session.bridge = `kb-${callId}`;
    await ari.createBridge(session.bridge);
    await ari.addToBridge(session.bridge, [session.main, channel.id]);
    session.phase = "talking";
    session.answeredAt = Date.now();
    const [{ recordCalls }, prompts] = await this.inWorkspace(session, () => Promise.all([this.phone.settings(), this.phone.prompts()]));
    if (recordCalls && prompts.recorded) await ari.playOnBridge(session.bridge, [sound(prompts.recorded)]).catch(() => undefined);
    await this.startRecording(session);
  }

  // ---- Transfers ----

  /**
   * Transfers an incoming call the person is on: their side ends, the caller hears the hold message then music while
   * the route rings; the first to answer takes it. Nobody in time: it rings the person who transferred it, then
   * voicemail.
   */
  async transfer(user: AuthUser, callId: string, route: string): Promise<void> {
    const session = this.sessions.get(callId);
    if (!session || session.kind !== "in" || session.phase !== "talking" || !session.bridge) throw new BadRequestException("Only an incoming call in progress can be transferred.");
    const target = await this.phone.firstStep(route, null, true);
    const endpoints = target ? await this.endpointsOf(target, user.id) : [];
    if (endpoints.length === 0) {
      throw new BadRequestException({ statusCode: 400, message: "Nobody there can take the call right now (no extension or phone number).", fieldErrors: { target: ["nobody"] } });
    }
    const ari = this.client;
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { id: true, name: true } });
    await this.prisma.call.update({ where: { id: callId }, data: { transferRoute: route, transferById: me.id, transferStartedAt: new Date(), transferTakenAt: null } });
    session.phase = "holding";
    session.transferBy = me;
    const leaving = session.other;
    session.other = null;
    if (leaving) {
      this.channels.delete(leaving);
      await ari.hangup(leaving);
    }
    const [prompts, { ringSeconds }] = await Promise.all([this.phone.prompts(), this.phone.settings()]);
    session.holdPlayback = await ari.playOnBridge(session.bridge, [sound(prompts.hold ?? ASTERISK_SOUNDS.hold)]).catch(() => null);
    if (!session.holdPlayback) await ari.bridgeMoh(session.bridge);
    await this.ringLegs(session, endpoints, ringSeconds, { "PJSIP_HEADER(add,X-Kouland-Transferred-By)": encodeURIComponent(me.name) });
    if (session.legs.size === 0) return this.transferNotTaken(session);
    session.timer = setTimeout(() => void this.inWorkspace(session, () => this.transferNotTaken(session)).catch((e) => this.logger.warn(String(e))), ringSeconds * 1000 + TRANSFER_GRACE_MS);
    session.timer.unref?.();
  }

  /** Nobody took the transferred call: it rings the person who transferred it again, then voicemail. */
  private async transferNotTaken(session: Session): Promise<void> {
    if (session.phase !== "holding") return;
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    this.stopLegs(session);
    await this.prisma.call.updateMany({ where: { id: session.callId, transferTakenAt: null }, data: { transferRoute: null } });
    const by = session.transferBy;
    session.transferBy = null;
    if (!by) return this.noAnswer(session);
    session.route = `u:${by.id}`;
    // Still on hold music while it rings back.
    return this.ringStep(session, 0);
  }

  // ---- The browser phone ----

  /** The person's extension, signed in by the CRM in their browser over WebSocket (SIP over WSS). */
  async browserPhone(user: AuthUser): Promise<BrowserPhone> {
    const config = freepbxConfig();
    const off: BrowserPhone = { enabled: false, provider: "freepbx", identity: null, token: null, expiresAt: null, sip: null };
    if (!config?.wssUrl || !config.sipDomain) return off;
    const me = await this.prisma.user.findUnique({ where: { id: user.id }, select: { sipExtension: true, sipSecretEnc: true } });
    if (!me?.sipExtension || !me.sipSecretEnc) return off;
    let password: string;
    try {
      password = decryptSecret(me.sipSecretEnc);
    } catch {
      return off;
    }
    const iceServers = await turnIceServers();
    return {
      enabled: true,
      provider: "freepbx",
      identity: me.sipExtension,
      token: null,
      expiresAt: null,
      sip: { wssUrl: config.wssUrl, domain: config.sipDomain, extension: me.sipExtension, password, iceServers },
    };
  }
}
