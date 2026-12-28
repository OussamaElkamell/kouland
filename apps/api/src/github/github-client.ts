import { BadGatewayException, BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHmac, createSign } from "node:crypto";
import { safeEqual } from "../common/secrets";

/**
 * Kouland's GitHub App. The CRM signs in as the App with a short JSON Web Token (RS256, its private key), then asks
 * GitHub for an access token per installation (valid one hour). Every call to an organization uses that token, so
 * the CRM can only do what the App's permissions allow, on the organizations it is installed on.
 *
 * The App is registered from the CRM (Settings → GitHub → Set up GitHub, stored encrypted) or given by the server's
 * variables, which win: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY (PEM; "\n" may be written as two characters),
 * GITHUB_APP_SLUG (the name in github.com/apps/<slug>), GITHUB_WEBHOOK_SECRET. GITHUB_API_URL and GITHUB_WEB_URL are
 * only for tests (a stand-in GitHub).
 */
export interface GithubAppConfig {
  appId: string;
  privateKey: string;
  slug: string;
}

/** The App registered from the CRM. */
export interface StoredGithubApp extends GithubAppConfig {
  webhookSecret: string | null;
  ownerLogin: string;
  ownerType: string;
}

let loadStored: () => Promise<StoredGithubApp | null> = async () => null;

/** Set once by the service: how to read the App registered from the CRM. Read each time, so every API instance agrees. */
export function useStoredApp(loader: () => Promise<StoredGithubApp | null>): void {
  loadStored = loader;
}

/** The App given by the server's variables. */
export function serverApp(): GithubAppConfig | null {
  const appId = (process.env.GITHUB_APP_ID ?? "").trim();
  const privateKey = (process.env.GITHUB_APP_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  const slug = (process.env.GITHUB_APP_SLUG ?? "").trim();
  return appId && privateKey && slug ? { appId, privateKey, slug } : null;
}

export async function githubConfig(): Promise<GithubAppConfig | null> {
  return serverApp() ?? (await loadStored());
}

export async function requireGithub(): Promise<GithubAppConfig> {
  const config = await githubConfig();
  if (!config) throw new ServiceUnavailableException("GitHub is not set up yet. An administrator does it in Settings → GitHub.");
  return config;
}

/** The secret of the App in use: never the stored App's with the server's App, or the other way round. */
export async function githubWebhookSecret(): Promise<string | null> {
  if (serverApp()) return (process.env.GITHUB_WEBHOOK_SECRET ?? "").trim() || null;
  return (await loadStored())?.webhookSecret ?? null;
}

const apiUrl = () => (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");

export const webUrl = () => (process.env.GITHUB_WEB_URL || "https://github.com").replace(/\/+$/, "");

/** GitHub's signature of a webhook: "sha256=" + HMAC-SHA256 of the exact body with the webhook secret. */
export function validGithubSignature(secret: string, body: Buffer, signature: string | undefined): boolean {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return safeEqual(expected, signature);
}

/** The App's own token: valid 9 minutes, issued a minute in the past for clock drift (GitHub allows 10). */
export function appJwt(config: GithubAppConfig, now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: seconds - 60, exp: seconds + 540, iss: config.appId })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(body).sign(config.privateKey).toString("base64url");
  } catch {
    throw new ServiceUnavailableException("The GitHub App's private key is not valid (GITHUB_APP_PRIVATE_KEY: the .pem file GitHub gave).");
  }
  return `${body}.${signature}`;
}

export class GithubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** GitHub's answer as an error people can act on. */
export function toHttpError(error: unknown, what: string): Error {
  if (!(error instanceof GithubError)) return error instanceof Error ? error : new BadGatewayException(String(error));
  if (error.status === 404) return new NotFoundException(`${what} was not found on GitHub, or the App cannot see it.`);
  if (error.status === 403) return new BadRequestException(`GitHub refused: ${error.message}. Check the App's permissions and that it is installed on the organization.`);
  if (error.status === 422) return new ConflictException(`GitHub refused: ${error.message}`);
  return new BadGatewayException(`GitHub answered ${error.status}: ${error.message}`);
}

interface RequestOptions {
  /** Left out only to exchange a registration code, which needs no sign-in. */
  token?: string;
  body?: unknown;
}

async function call<T>(method: string, path: string, { token, body }: RequestOptions): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "kouland-crm",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new BadGatewayException(`GitHub could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const payload = data as { message?: string; errors?: { message?: string; field?: string; code?: string }[] } | null;
    const details = (payload?.errors ?? []).map((item) => item.message ?? [item.field, item.code].filter(Boolean).join(" ")).filter(Boolean);
    throw new GithubError(response.status, [payload?.message ?? response.statusText, ...details].join(": ").slice(0, 300));
  }
  return data as T;
}

export interface GhAccount {
  login: string;
  type: string;
  avatar_url?: string | null;
}

export interface GhInstallation {
  id: number;
  account: GhAccount | null;
  suspended_at?: string | null;
  html_url?: string;
}

export interface GhRepository {
  id: number;
  name: string;
  full_name: string;
  owner: { login: string };
  description: string | null;
  private: boolean;
  archived: boolean;
  is_template?: boolean;
  html_url: string;
  default_branch?: string | null;
  pushed_at?: string | null;
}

/** Installation tokens, kept until five minutes before they expire. */
const tokens = new Map<number, { token: string; expires: number }>();

export function forgetToken(installationId: number): void {
  tokens.delete(installationId);
}

export function forgetAllTokens(): void {
  tokens.clear();
}

/** GitHub's answer to a registration code: the new App and its secrets, given once. */
export interface GhNewApp {
  id: number;
  slug: string;
  name: string;
  owner: GhAccount;
  pem: string;
  webhook_secret: string | null;
}

export const github = {
  /** Exchanges the one-time code of a registration (valid one hour) for the App. */
  async convertManifest(code: string): Promise<GhNewApp> {
    return call("POST", `/app-manifests/${encodeURIComponent(code)}/conversions`, {});
  },

  async installation(installationId: number): Promise<GhInstallation> {
    return call("GET", `/app/installations/${installationId}`, { token: appJwt(await requireGithub()) });
  },

  async installations(): Promise<GhInstallation[]> {
    const jwt = appJwt(await requireGithub());
    const all: GhInstallation[] = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await call<GhInstallation[]>("GET", `/app/installations?per_page=100&page=${page}`, { token: jwt });
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  },

  async token(installationId: number): Promise<string> {
    const cached = tokens.get(installationId);
    if (cached && cached.expires > Date.now() + 5 * 60_000) return cached.token;
    const answer = await call<{ token: string; expires_at: string }>("POST", `/app/installations/${installationId}/access_tokens`, { token: appJwt(await requireGithub()) });
    tokens.set(installationId, { token: answer.token, expires: Date.parse(answer.expires_at) || Date.now() + 50 * 60_000 });
    return answer.token;
  },

  /** The repositories the installation was given (all of the organization's, or the ones chosen on GitHub). */
  async repositories(installationId: number): Promise<GhRepository[]> {
    const token = await github.token(installationId);
    const all: GhRepository[] = [];
    for (let page = 1; page <= 20; page++) {
      const batch = await call<{ repositories: GhRepository[] }>("GET", `/installation/repositories?per_page=100&page=${page}`, { token });
      all.push(...batch.repositories);
      if (batch.repositories.length < 100) break;
    }
    return all;
  },

  async createRepository(
    installationId: number,
    org: string,
    input: { name: string; description: string | null; private: boolean; template: string | null },
  ): Promise<GhRepository> {
    const token = await github.token(installationId);
    const body = { name: input.name, description: input.description ?? undefined, private: input.private };
    if (input.template) {
      return call("POST", `/repos/${input.template}/generate`, { token, body: { ...body, owner: org } });
    }
    return call("POST", `/orgs/${encodeURIComponent(org)}/repos`, { token, body });
  },
};

/** Where an administrator installs the App; `state` brings the browser back to the right workspace. */
export function installUrl(config: GithubAppConfig, state: string): string {
  return `${webUrl()}/apps/${encodeURIComponent(config.slug)}/installations/new?state=${encodeURIComponent(state)}`;
}

/** Where the installation's repositories and permissions are changed on GitHub. */
export function installationSettingsUrl(login: string, accountType: string, installationId: number): string {
  return accountType === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(login)}/settings/installations/${installationId}`
    : `https://github.com/settings/installations/${installationId}`;
}

/** Where the App itself is changed or deleted on GitHub. */
export function appSettingsUrl(app: { ownerLogin: string; ownerType: string; slug: string }): string {
  const base = app.ownerType === "Organization" ? `https://github.com/organizations/${encodeURIComponent(app.ownerLogin)}/settings/apps` : "https://github.com/settings/apps";
  return `${base}/${encodeURIComponent(app.slug)}`;
}

/** Where the browser posts the manifest: the organization's new App page, or the signed-in person's own. */
export function newAppUrl(organization: string | null, state: string): string {
  const path = organization ? `/organizations/${encodeURIComponent(organization)}/settings/apps/new` : "/settings/apps/new";
  return `${webUrl()}${path}?state=${encodeURIComponent(state)}`;
}

/**
 * The App as GitHub registers it: every address, permission and event the CRM needs, and installable on any account
 * (`public`), so several organizations can be connected. The person confirms the name on GitHub.
 * GitHub refuses a webhook it cannot reach: without a public https address (a developer's computer) there is none.
 */
export function appManifest(urls: { home: string; created: string; installed: string; webhook: string }): Record<string, unknown> {
  const reachable = urls.webhook.startsWith("https://");
  return {
    name: "Kouland CRM",
    url: urls.home,
    description: "Connects GitHub organizations to Kouland CRM.",
    public: true,
    redirect_url: urls.created,
    setup_url: urls.installed,
    setup_on_update: true,
    default_permissions: { administration: "write", issues: "write", pull_requests: "read", metadata: "read", members: "write", organization_administration: "read" },
    // GitHub sends every App its installation events without asking for them.
    ...(reachable ? { hook_attributes: { url: urls.webhook, active: true }, default_events: ["issues", "pull_request", "member", "organization"] } : {}),
  };
}
