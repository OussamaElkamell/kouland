import { createHmac } from "node:crypto";
import { BadGatewayException } from "@nestjs/common";
import { clientIdentity, fetchRecording, twimlDial, twimlDialMany, twimlConfirm, twimlHold, twimlHoldMusic, twimlMenu, twimlNotice, twimlSay, twimlTakeFromQueue, twimlVoicemail, userIdFromClient, voiceAccessToken } from "./twilio";

const config = {
  accountSid: "AC123",
  authToken: "token",
  phoneNumber: "+12244299668",
  apiKeySid: "SK456",
  apiKeySecret: "secret",
  twimlAppSid: "AP789",
};

describe("Twilio helpers", () => {
  it("builds a Voice access token signed with the API key secret", () => {
    const token = voiceAccessToken(config, "crm_abc", 3600, 1_700_000_000);
    const [header, payload, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" });
    const body = JSON.parse(Buffer.from(payload!, "base64url").toString());
    expect(body).toMatchObject({
      iss: "SK456",
      sub: "AC123",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
      grants: { identity: "crm_abc", voice: { incoming: { allow: true }, outgoing: { application_sid: "AP789" } } },
    });
    expect(body.jti).toMatch(/^SK456-1700000000-/);
    expect(signature).toBe(createHmac("sha256", "secret").update(`${header}.${payload}`).digest("base64url"));
  });

  it("names browser phones and reads them back", () => {
    expect(clientIdentity("cm1abc-9")).toBe("crm_cm1abc_9");
    expect(userIdFromClient("client:crm_cm1abc")).toBe("cm1abc");
    expect(userIdFromClient("+12244299668")).toBeNull();
    expect(userIdFromClient(undefined)).toBeNull();
  });

  it("rings phones and browsers at once, ten at most", () => {
    const xml = twimlDialMany({
      numbers: [{ number: "+21629014900", url: "https://api/answered?call=1&user=" }],
      clients: Array.from({ length: 12 }, (_, i) => ({ identity: `crm_u${i}`, url: `https://api/answered?call=1&user=u${i}`, parameters: { customerName: "Ali & Co" } })),
      action: "https://api/voice/dial?call=1&step=0",
      timeout: 20,
      callerId: "+15550001111",
    });
    expect(xml).toContain('<Number url="https://api/answered?call=1&amp;user=" method="POST">+21629014900</Number>');
    expect(xml).toContain('<Client url="https://api/answered?call=1&amp;user=u0" method="POST"><Identity>crm_u0</Identity><Parameter name="customerName" value="Ali &amp; Co"/></Client>');
    expect((xml.match(/<Number|<Client/g) ?? []).length).toBe(10);
    expect(xml).toContain('timeout="20" action="https://api/voice/dial?call=1&amp;step=0" method="POST" callerId="+15550001111"');
  });
});

describe("phone menu and voicemail TwiML", () => {
  it("reads the menu in its language while listening for one key, and goes on without one", () => {
    const xml = twimlMenu({ prompt: "Pour Ventes & Devis, tapez 1.", language: "fr", action: "https://api/voice/menu?call=1&try=0", noInput: "https://api/voice/menu?call=1&try=0" });
    expect(xml).toContain('<Gather input="dtmf" numDigits="1" timeout="6" action="https://api/voice/menu?call=1&amp;try=0" method="POST">');
    expect(xml).toContain('<Say language="fr-FR" voice="Polly.Lea">Pour Ventes &amp; Devis, tapez 1.</Say></Gather>');
    expect(xml).toContain('<Redirect method="POST">https://api/voice/menu?call=1&amp;try=0</Redirect>');
  });

  it("records a voicemail after the prompt and reports it to the recording callback", () => {
    const xml = twimlVoicemail({ prompt: "Leave a message.", language: "en", action: "https://api/done?call=1", recordingCallback: "https://api/voicemail?call=1", maxSeconds: 120 });
    expect(xml).toContain('<Say language="en-US" voice="Polly.Joanna">Leave a message.</Say><Record maxLength="120"');
    expect(xml).toContain('recordingStatusCallback="https://api/voicemail?call=1" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"');
    expect(xml).toMatch(/<Hangup\/><\/Response>$/);
  });

  it("speaks the closing messages in the chosen language", () => {
    expect(twimlSay("Gracias.", "es")).toContain('<Say language="es-ES" voice="Polly.Lucia">Gracias.</Say><Hangup/>');
  });

  it("only downloads recordings from Twilio", async () => {
    await expect(fetchRecording(config, "https://evil.example/recording")).rejects.toBeInstanceOf(BadGatewayException);
  });
});

describe("call recording TwiML", () => {
  it("reads the notice before ringing and records both sides from the answer", () => {
    const xml = twimlDialMany({
      numbers: [{ number: "+19185550123", url: "https://api.example.com/answered" }],
      clients: [],
      action: "https://api.example.com/dial",
      timeout: 20,
      callerId: "+18445264621",
      notice: { message: "Cet appel peut être enregistré.", language: "fr" },
      record: "https://api.example.com/recording?call=c1",
    });
    expect(xml.indexOf("<Say")).toBeLessThan(xml.indexOf("<Dial"));
    expect(xml).toContain('language="fr-FR"');
    expect(xml).toContain('record="record-from-answer-dual" recordingStatusCallback="https://api.example.com/recording?call=c1"');
  });

  it("does not record or announce when recording is off", () => {
    const xml = twimlDial({ number: "+19185550123", action: "https://api.example.com/dial", timeout: 30, callerId: "+18445264621" });
    expect(xml).not.toContain("record=");
    expect(xml).toContain("<Number>+19185550123</Number>");
  });

  it("plays the notice to the customer when they answer, then connects without hanging up", () => {
    const xml = twimlDial({ number: "+19185550123", action: "a", timeout: 30, callerId: "+1", answerUrl: "https://api.example.com/notice", record: "https://api.example.com/rec" });
    expect(xml).toContain('<Number url="https://api.example.com/notice" method="POST">+19185550123</Number>');
    expect(twimlNotice("This call may be recorded.")).not.toContain("<Hangup");
  });
});

describe("call transfer TwiML", () => {
  it("puts the caller on hold in the call's queue, with music, after the message", () => {
    const xml = twimlHold({ message: "Please hold while we transfer your call.", language: "en", queue: "transfer_c1", waitUrl: "https://api.example.com/wait", action: "https://api.example.com/left" });
    expect(xml.indexOf("<Say")).toBeLessThan(xml.indexOf("<Enqueue"));
    expect(xml).toContain('<Enqueue waitUrl="https://api.example.com/wait" waitUrlMethod="POST" action="https://api.example.com/left" method="POST">transfer_c1</Enqueue>');
    expect(twimlHoldMusic()).toMatch(/<Play>http.+\.mp3<\/Play>/);
  });

  it("connects the person who takes it to the waiting caller, recorded when asked", () => {
    expect(twimlTakeFromQueue({ queue: "transfer_c1" })).toContain("<Dial><Queue>transfer_c1</Queue></Dial>");
    expect(twimlTakeFromQueue({ queue: "transfer_c1", record: "https://api.example.com/rec" })).toContain('record="record-from-answer-dual"');
  });

  it("asks someone who answered a phone to press a key, and hangs up without one", () => {
    const xml = twimlConfirm({ message: "Press 1 to take it.", language: "en", action: "https://api.example.com/take" });
    expect(xml).toContain('<Gather input="dtmf" numDigits="1"');
    expect(xml.endsWith("<Hangup/></Response>")).toBe(true);
  });
});
