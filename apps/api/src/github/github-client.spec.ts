import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { appJwt, appManifest, installationSettingsUrl, newAppUrl, validGithubSignature } from "./github-client";
import { GithubService } from "./github.service";

describe("GitHub client", () => {
  it("signs the App's token with its private key (RS256), issued a minute early and valid nine minutes", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const token = appJwt({ appId: "123", privateKey: pem, slug: "kouland" }, now);
    const [header, payload, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(payload!, "base64url").toString())).toEqual({ iat: now / 1000 - 60, exp: now / 1000 + 540, iss: "123" });
    expect(createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
  });

  it("refuses a private key that is not one", () => {
    expect(() => appJwt({ appId: "1", privateKey: "not a key", slug: "x" })).toThrow(/private key is not valid/);
  });

  it("accepts only webhooks signed with the secret over the exact body", () => {
    const body = Buffer.from('{"action":"deleted"}');
    const good = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
    expect(validGithubSignature("s3cret", body, good)).toBe(true);
    expect(validGithubSignature("other", body, good)).toBe(false);
    expect(validGithubSignature("s3cret", Buffer.from('{"action":"created"}'), good)).toBe(false);
    expect(validGithubSignature("s3cret", body, undefined)).toBe(false);
    expect(validGithubSignature("s3cret", body, good.replace("sha256=", "sha1="))).toBe(false);
  });

  it("points to the installation's settings on GitHub", () => {
    expect(installationSettingsUrl("kouland", "Organization", 9)).toBe("https://github.com/organizations/kouland/settings/installations/9");
    expect(installationSettingsUrl("me", "User", 9)).toBe("https://github.com/settings/installations/9");
  });

  it("reads the workspace back from the installation state, and nothing else", () => {
    const state = Buffer.from(JSON.stringify({ w: "ckworkspace1" })).toString("base64url");
    expect(GithubService.stateWorkspace(state)).toBe("ckworkspace1");
    expect(GithubService.stateWorkspace(Buffer.from(JSON.stringify({ w: "x/../y" })).toString("base64url"))).toBeNull();
    expect(GithubService.stateWorkspace("garbage")).toBeNull();
    expect(GithubService.stateWorkspace(undefined)).toBeNull();
  });
});

describe("registering the App", () => {
  const urls = { home: "https://crm.test", created: "https://crm.test/backend/api/github/app-created", installed: "https://crm.test/backend/api/github/installed", webhook: "https://crm.test/backend/api/webhooks/github" };

  it("asks for an App any account can install, with the CRM's addresses", () => {
    expect(appManifest(urls)).toMatchObject({ public: true, redirect_url: urls.created, setup_url: urls.installed, setup_on_update: true, hook_attributes: { url: urls.webhook, active: true } });
  });

  it("leaves the webhook and its events out without a public https address (GitHub refuses them)", () => {
    const manifest = appManifest({ ...urls, webhook: "http://localhost:4100/api/webhooks/github" });
    expect(manifest).not.toHaveProperty("hook_attributes");
    expect(manifest).not.toHaveProperty("default_events");
  });

  it("goes to the organization's page, or the person's own", () => {
    expect(newAppUrl("kouland", "a.b")).toBe("https://github.com/organizations/kouland/settings/apps/new?state=a.b");
    expect(newAppUrl(null, "a.b")).toBe("https://github.com/settings/apps/new?state=a.b");
  });
});
