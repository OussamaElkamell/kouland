// Rebuilds the end-to-end database from every migration (what a new production database goes through), then
// creates the first administrator with the same command production uses. Run by the API's test web server, with
// DATABASE_URL pointing at the `_e2e` database.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const api = resolve(import.meta.dirname, "../apps/api");
if (!/_e2e(\?|$)/.test(new URL(process.env.DATABASE_URL).pathname)) {
  throw new Error("Refusing to reset a database whose name does not end in _e2e.");
}
const run = (args) => execFileSync(process.execPath, args, { cwd: api, stdio: "inherit", env: process.env });
const prisma = resolve(api, "node_modules/prisma/build/index.js");
run([prisma, "migrate", "reset", "--force", "--skip-seed", "--skip-generate"]);
run(["dist/cli/create-admin.js", "--email", "admin@e2e.kouland.test", "--name", "E2E Admin"]);
