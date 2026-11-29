// Starts the end-to-end servers and keeps them running (`node e2e/serve.mjs`), so tests can be rerun quickly with
// E2E_REUSE=1. Same setup as the Playwright config: fresh _e2e database, production builds.
import { spawn } from "node:child_process";
const { apiEnv, webEnv, WEB_PORT, repoRoot } = await import("./env.ts");
const start = (command, env) => spawn(command, { cwd: repoRoot, env: { ...process.env, ...env }, shell: true, stdio: "inherit" });
start("node e2e/prepare-db.mjs && node apps/api/dist/main.js", apiEnv);
start(`pnpm --filter @kouland/web exec next build && pnpm --filter @kouland/web exec next start --port ${WEB_PORT}`, webEnv);
