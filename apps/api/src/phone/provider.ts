import type { PhoneProvider } from "@kouland/contracts";

/**
 * Which phone system the server uses: PHONE_PROVIDER=twilio (the default) or freepbx (the company's own FreePBX
 * server, with SMS through VoIP.ms). Calls, texts and numbers per workspace work the same with either.
 */
export function phoneProvider(): PhoneProvider {
  return process.env.PHONE_PROVIDER?.trim().toLowerCase() === "freepbx" ? "freepbx" : "twilio";
}

/**
 * Which service sends and receives texts: SMS_PROVIDER=twilio (the default, also with PHONE_PROVIDER=freepbx: calls
 * go through the PBX while texts stay with the Twilio number) or off.
 */
export function smsProvider(): "twilio" | "off" {
  return process.env.SMS_PROVIDER?.trim().toLowerCase() === "off" ? "off" : "twilio";
}
