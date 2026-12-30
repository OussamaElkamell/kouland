import { Logger } from "@nestjs/common";
import type { IceServer } from "@kouland/contracts";

/**
 * Cloudflare Realtime TURN, the relay for browser call audio: the browser and the PBX both reach it with outgoing
 * traffic, so the PBX needs no open ports.
 *   https://developers.cloudflare.com/realtime/turn/generate-credentials/
 *
 * Set, on the API:
 *   CLOUDFLARE_TURN_KEY_ID      the TURN key's ID (Cloudflare → Realtime → TURN Server)
 *   CLOUDFLARE_TURN_KEY_SECRET  its secret (starts with k1), shown once when the key is made
 * Without them the browser gets Cloudflare's public STUN server only (works when the PBX's audio ports are open).
 */
const STUN_ONLY: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];
/** Credentials last 48 hours (the most Cloudflare allows); a fresh set is fetched after 12. */
const TTL_SECONDS = 172_800;
const REUSE_MS = 12 * 60 * 60 * 1000;

const logger = new Logger("TURN");
let cached: { servers: IceServer[]; until: number } | null = null;

export function turnConfigured(): boolean {
  return Boolean(process.env.CLOUDFLARE_TURN_KEY_ID?.trim() && process.env.CLOUDFLARE_TURN_KEY_SECRET?.trim());
}

export async function turnIceServers(now = Date.now()): Promise<IceServer[]> {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const secret = process.env.CLOUDFLARE_TURN_KEY_SECRET?.trim();
  if (!keyId || !secret) return STUN_ONLY;
  if (cached && cached.until > now) return cached.servers;
  try {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: TTL_SECONDS }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as { iceServers?: unknown };
    const servers = parseIceServers(body.iceServers);
    if (!servers.length) throw new Error("no iceServers in the answer");
    cached = { servers, until: now + REUSE_MS };
    return servers;
  } catch (e) {
    logger.warn(`Could not get TURN credentials (${(e as Error).message}); the browser phone uses STUN only.`);
    return STUN_ONLY;
  }
}

/** Keeps well-formed entries only (the newer endpoint answers with an array, the older one with one object). */
export function parseIceServers(value: unknown): IceServer[] {
  const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
  const out: IceServer[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { urls, username, credential } = item as Record<string, unknown>;
    const valid = typeof urls === "string" || (Array.isArray(urls) && urls.every((u) => typeof u === "string"));
    if (!valid) continue;
    out.push({
      urls: urls as string | string[],
      ...(typeof username === "string" ? { username } : {}),
      ...(typeof credential === "string" ? { credential } : {}),
    });
  }
  return out;
}

/** For tests. */
export function resetTurnCache(): void {
  cached = null;
}
