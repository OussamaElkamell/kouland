import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

/**
 * The end-to-end environment: its own database (`<your database>_e2e`, rebuilt from every migration on each run),
 * the API on port 4200 and a production build of the website + CRM on port 3200. Emails, the email sync and
 * reminders are off, so a test run never sends anything.
 */
export const API_PORT = 4200;
export const WEB_PORT = 3200;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}/api`;
export const ADMIN = { email: "admin@e2e.kouland.test", name: "E2E Admin", password: "E2e-admin-password-1" };

// Run from the repository root (pnpm e2e) or from e2e/.
const root = existsSync(resolve(process.cwd(), "apps/api")) ? process.cwd() : resolve(process.cwd(), "..");
const local = parseEnv(readFileSync(resolve(root, "apps/api/.env"), "utf8"));
const url = new URL(local.DATABASE_URL ?? "postgresql://localhost:5432/kouland_crm");
url.pathname = `${url.pathname.replace(/\/$/, "")}_e2e`;

export const apiEnv: Record<string, string> = {
  ...local,
  NODE_ENV: "production",
  DATABASE_URL: url.toString(),
  API_PORT: String(API_PORT),
  PORT: String(API_PORT),
  CORS_ORIGINS: WEB_URL,
  APP_URL: WEB_URL,
  PUBLIC_API_URL: `http://localhost:${API_PORT}`,
  // Nothing leaves the machine during tests.
  BREVO_API_KEY: "",
  EMAIL_SYNC: "off",
  REMINDERS: "off",
  TWILIO_ACCOUNT_SID: "",
  GOOGLE_CLIENT_ID: "",
  MICROSOFT_CLIENT_ID: "",
  INTEGRATIONS_KEY: local.INTEGRATIONS_KEY || "0".repeat(64),
  ADMIN_PASSWORD: ADMIN.password,
};

export const webEnv: Record<string, string> = {
  NEXT_PUBLIC_API_URL: API_URL,
  NEXT_PUBLIC_SITE_URL: WEB_URL,
};

export const repoRoot = root;
/** The signed-in administrator, saved by the setup test. */
export const ADMIN_STATE = resolve(root, "e2e/.auth/admin.json");
