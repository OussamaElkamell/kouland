import { BadGatewayException, Logger, ServiceUnavailableException } from "@nestjs/common";
import { EventEmitter } from "node:events";
import { phoneProvider } from "../provider";

/**
 * Asterisk REST Interface (ARI), the way the CRM drives calls on the FreePBX server.
 *   REST:   https://docs.asterisk.org/Configuration/Interfaces/Asterisk-REST-Interface-ARI/
 *   Events: a WebSocket on /ari/events; calls handed to the app (Stasis) arrive as StasisStart.
 *
 * Set, on the API:
 *   FREEPBX_ARI_URL       https://pbx.example.com:8089 (Asterisk's HTTP server; /ari is added)
 *   FREEPBX_ARI_USERNAME  an ARI user (FreePBX → Settings → Asterisk REST Interface Users)
 *   FREEPBX_ARI_PASSWORD
 *   FREEPBX_ARI_APP       the Stasis app name used in the dialplan (default kouland-crm)
 *   FREEPBX_ACCESS_CLIENT_ID, FREEPBX_ACCESS_CLIENT_SECRET
 *                         a Cloudflare Access service token, when the PBX is behind a Cloudflare Tunnel (optional)
 *   FREEPBX_TRUNK_DIAL    how to call an outside number, {number} replaced, e.g. PJSIP/{number}@twilio
 *   FREEPBX_EXTENSION_DIAL how to ring an account's extension (default PJSIP/{extension})
 *   FREEPBX_WSS_URL       the browser phone's address, e.g. wss://pbx.example.com:8089/ws
 *   FREEPBX_SIP_DOMAIN    the SIP domain extensions sign in to, e.g. pbx.example.com
 */
export interface FreePbxConfig {
  baseUrl: string;
  username: string;
  password: string;
  app: string;
  trunkDial: string;
  extensionDial: string;
  wssUrl: string | null;
  sipDomain: string | null;
  /** Headers that let the API through Cloudflare Access (none when the PBX is reached directly). */
  accessHeaders: Record<string, string>;
}

export function freepbxConfig(): FreePbxConfig | null {
  if (phoneProvider() !== "freepbx") return null;
  const baseUrl = process.env.FREEPBX_ARI_URL?.trim().replace(/\/+$/, "").replace(/\/ari$/, "");
  const username = process.env.FREEPBX_ARI_USERNAME?.trim();
  const password = process.env.FREEPBX_ARI_PASSWORD?.trim();
  const trunkDial = process.env.FREEPBX_TRUNK_DIAL?.trim();
  if (!baseUrl || !username || !password || !trunkDial) return null;
  const accessId = process.env.FREEPBX_ACCESS_CLIENT_ID?.trim();
  const accessSecret = process.env.FREEPBX_ACCESS_CLIENT_SECRET?.trim();
  return {
    baseUrl,
    username,
    password,
    app: process.env.FREEPBX_ARI_APP?.trim() || "kouland-crm",
    trunkDial,
    extensionDial: process.env.FREEPBX_EXTENSION_DIAL?.trim() || "PJSIP/{extension}",
    wssUrl: process.env.FREEPBX_WSS_URL?.trim() || null,
    sipDomain: process.env.FREEPBX_SIP_DOMAIN?.trim() || null,
    accessHeaders: accessId && accessSecret ? { "CF-Access-Client-Id": accessId, "CF-Access-Client-Secret": accessSecret } : {},
  };
}

export function requireFreePbx(): FreePbxConfig {
  const config = freepbxConfig();
  if (!config) throw new ServiceUnavailableException("The phone is not set up on the server (FreePBX: FREEPBX_ARI_URL, user, password and FREEPBX_TRUNK_DIAL).");
  return config;
}

/** The dial string for an outside number through the trunk ("PJSIP/{number}@twilio" → "PJSIP/+13125550100@twilio"). */
export function trunkEndpoint(config: FreePbxConfig, number: string): string {
  return config.trunkDial.replace("{number}", number);
}

/** The dial string for an account's extension ("PJSIP/{extension}" → "PJSIP/1001"). */
export function extensionEndpoint(config: FreePbxConfig, extension: string): string {
  return config.extensionDial.replace("{extension}", extension);
}

/** What the call engine uses of the client (a stand-in in tests). */
export type AriApi = Pick<
  AriClient,
  | "config"
  | "connected"
  | "answer"
  | "hangup"
  | "ring"
  | "ringStop"
  | "play"
  | "stopPlayback"
  | "originate"
  | "recordChannel"
  | "createBridge"
  | "addToBridge"
  | "removeFromBridge"
  | "destroyBridge"
  | "playOnBridge"
  | "bridgeMoh"
  | "stopBridgeMoh"
  | "recordBridge"
  | "recordingFile"
  | "on"
  | "close"
>;

/** An ARI event (only the fields the CRM reads). */
export interface AriEvent {
  type: string;
  application?: string;
  args?: string[];
  channel?: AriChannel;
  digit?: string;
  playback?: { id: string; state?: string };
  recording?: { name: string; state?: string; duration?: number; target_uri?: string };
  cause?: number;
}

export interface AriChannel {
  id: string;
  name: string;
  state: string;
  caller: { name: string; number: string };
  connected?: { name: string; number: string };
  dialplan?: { context: string; exten: string };
}

export interface OriginateInput {
  endpoint: string;
  /** Chosen by the CRM, so events can be matched before the channel answers. */
  channelId: string;
  appArgs: string[];
  callerId?: string;
  timeout: number;
  /** Channel variables, e.g. PJSIP_HEADER(add,X-Kouland-Call) for the browser phone. */
  variables?: Record<string, string>;
}

/**
 * How often the event stream sends a ping. A stream with no traffic is closed by proxies on the way (Cloudflare's tunnel
 * does after about 100 s), so the CRM would miss the calls that start while it reconnects.
 */
export const ARI_KEEPALIVE_MS = 30_000;

/** The ping: a REST request sent over the event stream itself (Asterisk 22.4+ answers it with a "RESTResponse"). */
export function keepaliveMessage(id: string): string {
  return JSON.stringify({ type: "RESTRequest", transaction_id: id, request_id: id, method: "GET", uri: "asterisk/ping" });
}

/**
 * The REST calls and the event stream. Emits "event" (AriEvent), "connected" and "disconnected"; reconnects by
 * itself (1 s, doubling up to 30 s).
 */
export class AriClient extends EventEmitter {
  private readonly logger = new Logger("FreePBX");
  private socket: WebSocket | null = null;
  private retry = 1000;
  private closed = false;
  private keepalive: NodeJS.Timeout | null = null;
  connected = false;

  constructor(readonly config: FreePbxConfig) {
    super();
  }

  private get auth(): string {
    return `Basic ${Buffer.from(`${this.config.username}:${this.config.password}`).toString("base64")}`;
  }

  connect(): void {
    this.closed = false;
    const url = new URL(`${this.config.baseUrl}/ari/events`);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("app", this.config.app);
    url.searchParams.set("api_key", `${this.config.username}:${this.config.password}`);
    url.searchParams.set("subscribeAll", "false");
    // Node's WebSocket takes request headers as an option, which the browser type does not know.
    const options = { headers: this.config.accessHeaders } as unknown as string[];
    const socket = new WebSocket(url, options);
    this.socket = socket;
    // Once Asterisk has answered a ping, a stream silent for 3 pings is dead (a half-open socket): start a new one.
    let answersPings = false;
    let lastHeard = Date.now();
    socket.addEventListener("open", () => {
      this.connected = true;
      this.retry = 1000;
      this.logger.log(`Connected to ARI app "${this.config.app}".`);
      this.emit("connected");
      let sent = 0;
      this.keepalive = setInterval(() => {
        if (answersPings && Date.now() - lastHeard > 3 * ARI_KEEPALIVE_MS) {
          this.logger.warn("ARI connection silent; reconnecting.");
          socket.close();
          return;
        }
        try {
          socket.send(keepaliveMessage(`kc-ping-${++sent}`));
        } catch {
          /* closing: "close" reconnects */
        }
      }, ARI_KEEPALIVE_MS);
      this.keepalive.unref();
    });
    socket.addEventListener("message", (message) => {
      lastHeard = Date.now();
      try {
        const data = JSON.parse(String(message.data)) as AriEvent;
        if (data.type === "RESTResponse") {
          answersPings = true;
          return;
        }
        this.emit("event", data);
      } catch (error) {
        this.logger.warn(`Unreadable ARI event: ${String(error)}`);
      }
    });
    socket.addEventListener("close", () => {
      if (this.keepalive) clearInterval(this.keepalive);
      this.keepalive = null;
      const was = this.connected;
      this.connected = false;
      this.socket = null;
      if (was) this.emit("disconnected");
      if (this.closed) return;
      if (was) this.logger.warn("ARI connection lost; reconnecting.");
      setTimeout(() => this.connect(), this.retry).unref();
      this.retry = Math.min(this.retry * 2, 30_000);
    });
    socket.addEventListener("error", () => {
      /* "close" follows and reconnects */
    });
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
  }

  async request<T = unknown>(method: string, path: string, query: Record<string, string | number | boolean | undefined> = {}, body?: unknown): Promise<T> {
    const url = new URL(`${this.config.baseUrl}/ari${path}`);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, String(value));
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: { ...this.config.accessHeaders, Authorization: this.auth, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      throw new BadGatewayException(`Could not reach the FreePBX server (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new BadGatewayException(`FreePBX refused ${method} ${path}: ${response.status} ${text.slice(0, 200)}`);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json().catch(() => undefined)) as T;
  }

  // ---- Channels ----

  answer(channelId: string) {
    return this.request("POST", `/channels/${channelId}/answer`);
  }

  /** Hangs up; a channel already gone is not an error. */
  async hangup(channelId: string): Promise<void> {
    await this.request("DELETE", `/channels/${channelId}`).catch(() => undefined);
  }

  ring(channelId: string) {
    return this.request("POST", `/channels/${channelId}/ring`);
  }

  ringStop(channelId: string) {
    return this.request("DELETE", `/channels/${channelId}/ring`).catch(() => undefined);
  }

  /** Plays recordings one after another ("sound:custom/menu"); answers with the playback's id. */
  async play(channelId: string, media: string[]): Promise<string> {
    const playback = await this.request<{ id: string }>("POST", `/channels/${channelId}/play`, { media: media.join(",") });
    return playback.id;
  }

  async stopPlayback(playbackId: string): Promise<void> {
    await this.request("DELETE", `/playbacks/${playbackId}`).catch(() => undefined);
  }

  startMoh(channelId: string) {
    return this.request("POST", `/channels/${channelId}/moh`);
  }

  stopMoh(channelId: string) {
    return this.request("DELETE", `/channels/${channelId}/moh`).catch(() => undefined);
  }

  /** Rings an endpoint; when it answers, the channel enters the app with `appArgs`. */
  originate(input: OriginateInput) {
    return this.request("POST", "/channels", {
      endpoint: input.endpoint,
      app: this.config.app,
      appArgs: input.appArgs.join(","),
      channelId: input.channelId,
      callerId: input.callerId,
      timeout: input.timeout,
    }, input.variables ? { variables: input.variables } : undefined);
  }

  /** Records what the channel says (voicemail): Asterisk keeps it as a stored recording named `name`. */
  recordChannel(channelId: string, name: string, maxSeconds: number) {
    return this.request("POST", `/channels/${channelId}/record`, {
      name,
      format: "wav",
      maxDurationSeconds: maxSeconds,
      maxSilenceSeconds: 10,
      beep: true,
      terminateOn: "#",
      ifExists: "overwrite",
    });
  }

  // ---- Bridges ----

  async createBridge(bridgeId: string): Promise<void> {
    await this.request("POST", "/bridges", { type: "mixing", bridgeId });
  }

  addToBridge(bridgeId: string, channelIds: string[]) {
    return this.request("POST", `/bridges/${bridgeId}/addChannel`, { channel: channelIds.join(",") });
  }

  removeFromBridge(bridgeId: string, channelId: string) {
    return this.request("POST", `/bridges/${bridgeId}/removeChannel`, { channel: channelId }).catch(() => undefined);
  }

  async destroyBridge(bridgeId: string): Promise<void> {
    await this.request("DELETE", `/bridges/${bridgeId}`).catch(() => undefined);
  }

  async playOnBridge(bridgeId: string, media: string[]): Promise<string> {
    const playback = await this.request<{ id: string }>("POST", `/bridges/${bridgeId}/play`, { media: media.join(",") });
    return playback.id;
  }

  bridgeMoh(bridgeId: string) {
    return this.request("POST", `/bridges/${bridgeId}/moh`).catch(() => undefined);
  }

  stopBridgeMoh(bridgeId: string) {
    return this.request("DELETE", `/bridges/${bridgeId}/moh`).catch(() => undefined);
  }

  /** Records the whole conversation in the bridge. */
  recordBridge(bridgeId: string, name: string) {
    return this.request("POST", `/bridges/${bridgeId}/record`, { name, format: "wav", ifExists: "overwrite" });
  }

  // ---- Recordings ----

  /** A stored recording's audio (WAV), streamed to someone who can see the call. */
  async recordingFile(name: string): Promise<Response> {
    const response = await fetch(`${this.config.baseUrl}/ari/recordings/stored/${encodeURIComponent(name)}/file`, { headers: { ...this.config.accessHeaders, Authorization: this.auth } }).catch(
      (error: unknown) => {
        throw new BadGatewayException(`Could not reach the FreePBX server (${error instanceof Error ? error.message : String(error)}).`);
      },
    );
    if (!response.ok || !response.body) throw new BadGatewayException(`FreePBX did not return the recording (${response.status}).`);
    return response;
  }
}
