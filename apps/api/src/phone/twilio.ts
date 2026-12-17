import { BadGatewayException, ServiceUnavailableException } from "@nestjs/common";
import { createHmac, randomBytes } from "node:crypto";
import type { MenuLanguage } from "@kouland/contracts";
import { safeEqual } from "../common/secrets";
import { phoneProvider, smsProvider } from "./provider";

/**
 * Twilio over its REST API and TwiML, with fetch.
 *   Calls:    https://www.twilio.com/docs/voice/api/call-resource
 *   Messages: https://www.twilio.com/docs/messaging/api/message-resource
 *   <Dial>:   https://www.twilio.com/docs/voice/twiml/dial
 *   Menu:     https://www.twilio.com/docs/voice/twiml/gather and https://www.twilio.com/docs/voice/twiml/record
 *   Recording: https://www.twilio.com/docs/voice/twiml/dial#record
 *   Transfer: https://www.twilio.com/docs/voice/twiml/enqueue, https://www.twilio.com/docs/voice/twiml/queue and
 *             https://www.twilio.com/docs/voice/tutorials/how-to-modify-calls-in-progress
 *   Security: https://www.twilio.com/docs/usage/security
 *   Browser:  https://www.twilio.com/docs/voice/sdks/javascript and https://www.twilio.com/docs/iam/access-tokens
 * Used when PHONE_PROVIDER is twilio (the default). Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER
 * (the number used when a workspace has none of its own, +1…); each workspace's numbers are set in the CRM. Calls in the browser
 * also need an API key (TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET) and a TwiML App (TWILIO_TWIML_APP_SID).
 */
export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  phoneNumber: string;
}

/** Calls through Twilio (PHONE_PROVIDER=twilio). */
export function twilioConfig(): TwilioConfig | null {
  // PHONE_PROVIDER=freepbx: calls do not go through Twilio, even when its variables are still set.
  if (phoneProvider() !== "twilio") return null;
  return twilioAccount();
}

/** Texts through Twilio (SMS_PROVIDER=twilio, the default): also with PHONE_PROVIDER=freepbx. */
export function twilioSmsConfig(): TwilioConfig | null {
  return smsProvider() === "twilio" ? twilioAccount() : null;
}

/** The Twilio account, whatever it is used for (checking webhook signatures). */
export function twilioAccount(): TwilioConfig | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const phoneNumber = process.env.TWILIO_PHONE_NUMBER?.trim();
  return accountSid && authToken && phoneNumber ? { accountSid, authToken, phoneNumber } : null;
}

export interface BrowserVoiceConfig extends TwilioConfig {
  apiKeySid: string;
  apiKeySecret: string;
  twimlAppSid: string;
}

/** Null when calls in the browser are not set up. */
export function browserVoiceConfig(): BrowserVoiceConfig | null {
  const config = twilioConfig();
  const apiKeySid = process.env.TWILIO_API_KEY_SID?.trim();
  const apiKeySecret = process.env.TWILIO_API_KEY_SECRET?.trim();
  const twimlAppSid = process.env.TWILIO_TWIML_APP_SID?.trim();
  return config && apiKeySid && apiKeySecret && twimlAppSid ? { ...config, apiKeySid, apiKeySecret, twimlAppSid } : null;
}

/** The browser phone's name at Twilio for a CRM account ("client:<identity>"): letters, digits and "_" only. */
export function clientIdentity(userId: string): string {
  return `crm_${userId.replace(/[^A-Za-z0-9]/g, "_")}`;
}

/** "client:crm_abc" → "abc" (as clientIdentity wrote it); null for a phone number. */
export function userIdFromClient(from: string | undefined): string | null {
  const match = /^client:crm_([A-Za-z0-9_]+)$/.exec(from ?? "");
  return match ? match[1]! : null;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/**
 * Access token for the Voice JavaScript SDK: a JWT signed (HS256) with the API key secret, allowed to receive calls
 * as `identity` and to place calls through the TwiML App.
 */
export function voiceAccessToken(config: BrowserVoiceConfig, identity: string, ttlSeconds: number, now = Math.floor(Date.now() / 1000)): string {
  const header = { typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${config.apiKeySid}-${now}-${randomBytes(4).toString("hex")}`,
    iss: config.apiKeySid,
    sub: config.accountSid,
    iat: now,
    exp: now + ttlSeconds,
    grants: { identity, voice: { incoming: { allow: true }, outgoing: { application_sid: config.twimlAppSid } } },
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  return `${unsigned}.${createHmac("sha256", config.apiKeySecret).update(unsigned).digest("base64url")}`;
}

export function requireTwilio(): TwilioConfig {
  const config = twilioConfig();
  if (!config) {
    throw new ServiceUnavailableException(
      phoneProvider() === "twilio" ? "The phone is not set up on the server (Twilio account and number)." : "The phone runs on FreePBX: this needs Twilio.",
    );
  }
  return config;
}

/**
 * X-Twilio-Signature: Base64(HMAC-SHA1(auth token, full URL + each POST parameter's name and value, sorted by
 * name)). Proves the request comes from Twilio.
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, name) => acc + name + params[name], url);
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export function validTwilioRequest(authToken: string, url: string, params: Record<string, string>, signature: string | undefined): boolean {
  if (!signature) return false;
  if (safeEqual(signature, twilioSignature(authToken, url, params))) return true;
  // Over HTTPS Twilio signs voice requests without the port and SMS ones with it: accept either form.
  const withoutPort = url.replace(/^(https?:\/\/[^/:]+):\d+/, "$1");
  return withoutPort !== url && safeEqual(signature, twilioSignature(authToken, withoutPort, params));
}

async function post(config: TwilioConfig, resource: string, params: URLSearchParams): Promise<{ sid: string; status: string }> {
  const base = (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/2010-04-01/Accounts/${config.accountSid}/${resource}.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
  } catch (error) {
    throw new BadGatewayException(`Could not reach Twilio (${error instanceof Error ? error.message : String(error)}).`);
  }
  const data = (await response.json().catch(() => ({}))) as { sid?: string; status?: string; message?: string; code?: number };
  if (!response.ok || !data.sid) throw new BadGatewayException(`Twilio refused it: ${data.message ?? response.status}${data.code ? ` (code ${data.code})` : ""}`);
  return { sid: data.sid, status: data.status ?? "queued" };
}

/**
 * Rings `to`; when answered, Twilio fetches TwiML from `url`. `statusCallback` hears when the call ends. `from`: the
 * workspace's number to show (else the server's number).
 */
export function createCall(config: TwilioConfig, input: { to: string; url: string; statusCallback?: string; timeout: number; from?: string }) {
  const params = new URLSearchParams({ To: input.to, From: input.from || config.phoneNumber, Url: input.url, Timeout: String(input.timeout) });
  if (input.statusCallback) {
    params.set("StatusCallback", input.statusCallback);
    params.append("StatusCallbackEvent", "completed");
  }
  return post(config, "Calls", params);
}

/** A call in progress runs new TwiML from now on (whatever it was doing stops). */
export function redirectCall(config: TwilioConfig, callSid: string, input: { twiml: string } | { url: string }) {
  return post(config, `Calls/${callSid}`, new URLSearchParams("twiml" in input ? { Twiml: input.twiml } : { Url: input.url, Method: "POST" }));
}

/** Stops a call: still ringing ("canceled") or in progress ("completed"). */
export function endCall(config: TwilioConfig, callSid: string, status: "canceled" | "completed") {
  return post(config, `Calls/${callSid}`, new URLSearchParams({ Status: status }));
}

export function sendMessage(config: TwilioConfig, input: { to: string; body: string; statusCallback?: string; from?: string }) {
  const params = new URLSearchParams({ To: input.to, From: input.from || config.phoneNumber, Body: input.body });
  if (input.statusCallback) params.set("StatusCallback", input.statusCallback);
  return post(config, "Messages", params);
}

// ---- TwiML ----

const xml = (value: string) => value.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

/**
 * Records both sides of a <Dial> from the moment someone answers (one channel each); Twilio posts the saved
 * recording to `callback`.
 */
const recordAttributes = (callback: string | undefined) =>
  callback ? ` record="record-from-answer-dual" recordingStatusCallback="${xml(callback)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"` : "";

/**
 * Rings one number. `answerUrl` runs on the called person's side when they answer, before the two are connected
 * (the recording notice). `record` records the conversation (see recordAttributes).
 */
export function twimlDial(input: { number: string; action: string; timeout: number; callerId: string; answerUrl?: string; record?: string }): string {
  const number = input.answerUrl ? `<Number url="${xml(input.answerUrl)}" method="POST">${xml(input.number)}</Number>` : `<Number>${xml(input.number)}</Number>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="${input.timeout}" action="${xml(input.action)}" method="POST" callerId="${xml(input.callerId)}"${recordAttributes(input.record)}>${number}</Dial></Response>`;
}

/**
 * Rings several phones and browsers at once: the first to answer takes the call and the others stop ringing (10 at
 * most). Each target's `url` runs when it answers, so the CRM knows who did.
 */
export function twimlDialMany(input: {
  numbers: Array<{ number: string; url: string }>;
  clients: Array<{ identity: string; url: string; parameters: Record<string, string> }>;
  action: string;
  timeout: number;
  callerId: string;
  /** Read to the caller before it rings (the recording notice). */
  notice?: { message: string; language: MenuLanguage };
  record?: string;
}): string {
  const numbers = input.numbers.map((n) => `<Number url="${xml(n.url)}" method="POST">${xml(n.number)}</Number>`);
  const clients = input.clients.map(
    (c) =>
      `<Client url="${xml(c.url)}" method="POST"><Identity>${xml(c.identity)}</Identity>${Object.entries(c.parameters)
        .map(([name, value]) => `<Parameter name="${xml(name)}" value="${xml(value)}"/>`)
        .join("")}</Client>`,
  );
  const notice = input.notice ? say(input.notice.message, input.notice.language) : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${notice}<Dial timeout="${input.timeout}" action="${xml(input.action)}" method="POST" callerId="${xml(input.callerId)}"${recordAttributes(input.record)}>${[...numbers, ...clients].slice(0, 10).join("")}</Dial></Response>`;
}

/** Amazon Polly voices Twilio offers for each menu language. */
const VOICES: Record<MenuLanguage, { language: string; voice: string }> = {
  en: { language: "en-US", voice: "Polly.Joanna" },
  fr: { language: "fr-FR", voice: "Polly.Lea" },
  es: { language: "es-ES", voice: "Polly.Lucia" },
};

const say = (message: string, language: MenuLanguage) =>
  `<Say language="${VOICES[language].language}" voice="${VOICES[language].voice}">${xml(message)}</Say>`;

export function twimlSay(message: string, language: MenuLanguage = "en"): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message, language)}<Hangup/></Response>`;
}

/** Reads `message` and ends without hanging up: for the called person's side of a <Dial>, which is then connected. */
export function twimlNotice(message: string, language: MenuLanguage = "en"): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say(message, language)}</Response>`;
}

/**
 * The phone menu: reads `prompt` while listening for one key, which Twilio posts to `action` (as `Digits`). With no
 * key, Twilio goes on to `noInput`.
 */
export function twimlMenu(input: { prompt: string; language: MenuLanguage; action: string; noInput: string; timeout?: number }): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    `<Gather input="dtmf" numDigits="1" timeout="${input.timeout ?? 6}" action="${xml(input.action)}" method="POST">${say(input.prompt, input.language)}</Gather>` +
    `<Redirect method="POST">${xml(input.noInput)}</Redirect></Response>`
  );
}

/**
 * Voicemail: reads `prompt`, then records up to `maxSeconds` after a beep. `recordingCallback` hears when the
 * recording is saved (with its address), even if the caller simply hangs up.
 */
export function twimlVoicemail(input: { prompt: string; language: MenuLanguage; action: string; recordingCallback: string; maxSeconds: number }): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say(input.prompt, input.language)}` +
    `<Record maxLength="${input.maxSeconds}" timeout="5" playBeep="true" finishOnKey="#" action="${xml(input.action)}" method="POST" ` +
    `recordingStatusCallback="${xml(input.recordingCallback)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"/>` +
    `<Hangup/></Response>`
  );
}

/**
 * Downloads a recording (MP3) from Twilio with the account's credentials, so the CRM can play it to signed-in people
 * without the recording being public. Only Twilio's own addresses are fetched.
 */
export async function fetchRecording(config: TwilioConfig, recordingUrl: string): Promise<Response> {
  const base = (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/+$/, "");
  if (!recordingUrl.startsWith(`${base}/`)) throw new BadGatewayException("Not a Twilio recording address.");
  const response = await fetch(`${recordingUrl.replace(/\.(mp3|wav)$/, "")}.mp3`, {
    headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}` },
  });
  if (!response.ok || !response.body) throw new BadGatewayException(`Twilio did not return the recording (${response.status}).`);
  return response;
}

/** Twilio's own hold music, free to use. */
export const HOLD_MUSIC_URL = "http://com.twilio.sounds.music.s3.amazonaws.com/MARKOVICHAMP-Borghestral.mp3";

/**
 * The caller waits on hold: `message`, then music (from `waitUrl`) in the queue `queue` until someone takes the
 * call (<Dial><Queue>) or the CRM moves the call on. `action` runs when the caller leaves the queue.
 */
export function twimlHold(input: { message: string; language: MenuLanguage; queue: string; waitUrl: string; action: string }): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>${say(input.message, input.language)}` +
    `<Enqueue waitUrl="${xml(input.waitUrl)}" waitUrlMethod="POST" action="${xml(input.action)}" method="POST">${xml(input.queue)}</Enqueue></Response>`
  );
}

/** The hold music, played once: Twilio asks the wait address again when it ends (the CRM checks the transfer then). */
export function twimlHoldMusic(url: string = HOLD_MUSIC_URL): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Play>${xml(url)}</Play></Response>`;
}

/** Takes the caller out of the queue: Twilio goes on to the <Enqueue> action (with QueueResult "leave"). */
export const TWIML_LEAVE_QUEUE = `<?xml version="1.0" encoding="UTF-8"?><Response><Leave/></Response>`;

/** Takes the caller waiting in `queue`: the two are connected. */
export function twimlTakeFromQueue(input: { queue: string; record?: string; before?: { message: string; language: MenuLanguage } }): string {
  const before = input.before ? say(input.before.message, input.before.language) : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${before}<Dial${recordAttributes(input.record)}><Queue>${xml(input.queue)}</Queue></Dial></Response>`;
}

/** Asks the person who answered a phone to press 1 (so a voicemail box answering does not take the call). */
export function twimlConfirm(input: { message: string; language: MenuLanguage; action: string }): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    `<Gather input="dtmf" numDigits="1" timeout="8" action="${xml(input.action)}" method="POST">${say(input.message, input.language)}</Gather>` +
    `<Hangup/></Response>`
  );
}

export const TWIML_HANGUP = `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;
export const TWIML_EMPTY = `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;

export function requireTwilioSms(): TwilioConfig {
  const config = twilioSmsConfig();
  if (!config) throw new ServiceUnavailableException(smsProvider() === "off" ? "Texts are turned off on the server (SMS_PROVIDER=off)." : "Texts are not set up on the server (Twilio account and number).");
  return config;
}
