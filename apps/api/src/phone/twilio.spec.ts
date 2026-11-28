import { createHmac } from "node:crypto";
import { clientIdentity, twimlDialMany, userIdFromClient, voiceAccessToken } from "./twilio";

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
