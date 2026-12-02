import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const TIMEOUT_MS = 5000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

interface IconLink {
  href: string;
  rel: string;
  size: number;
}

/**
 * The best icon a web page declares (`<link rel="icon" | "apple-touch-icon" ...>`), as an absolute address, or null.
 * Prefers square PNG/SVG icons of at least 32 px, then the largest one; a plain `favicon.ico` comes last.
 */
export function pickIcon(html: string, pageUrl: string): string | null {
  const head = html.slice(0, MAX_HTML_BYTES);
  const links: IconLink[] = [];
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = attribute(tag, "rel")?.toLowerCase() ?? "";
    if (!/(^|\s)(icon|shortcut icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/.test(rel)) continue;
    const href = attribute(tag, "href");
    if (!href || href.startsWith("data:")) continue;
    const sizes = attribute(tag, "sizes")?.toLowerCase() ?? "";
    const size = sizes === "any" ? 512 : Math.max(0, ...sizes.split(/\s+/).map((value) => Number(value.split("x")[0]) || 0));
    links.push({ href, rel, size: size || (rel.includes("apple-touch-icon") ? 180 : 0) });
  }
  const score = (link: IconLink) => {
    const ico = /\.ico(\?|#|$)/i.test(link.href);
    return (ico ? 0 : 1000) + Math.min(link.size, 512) + (link.href.endsWith(".svg") ? 300 : 0);
  };
  const best = links.sort((a, b) => score(b) - score(a))[0];
  if (!best) return null;
  try {
    const url = new URL(decodeEntities(best.href), pageUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Finds a website's logo for its platform chip: the icon its home page declares, else its `/favicon.ico` when that is
 * an image. Null when the site cannot be reached or has none. Only public http(s) addresses are fetched, and only the
 * page's HTML is read; the browser loads the icon itself from the website.
 */
export async function findWebsiteLogo(websiteUrl: string): Promise<string | null> {
  try {
    const page = await safeFetch(websiteUrl, "text/html");
    if (!page) return null;
    const html = await readText(page.response, MAX_HTML_BYTES);
    const declared = pickIcon(html, page.url);
    if (declared) return declared;
    const favicon = new URL("/favicon.ico", page.url).toString();
    const icon = await safeFetch(favicon, "image/*");
    await icon?.response.body?.cancel();
    return icon && icon.response.ok && (icon.response.headers.get("content-type") ?? "").startsWith("image/") ? icon.url : null;
  } catch {
    return null;
  }
}

/** GET with a time limit, following up to 3 redirects, refusing addresses on the local or private network. */
async function safeFetch(start: string, accept: string): Promise<{ response: Response; url: string } | null> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!(await isPublicHost(parsed.hostname))) return null;
    const response = await fetch(parsed, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: accept, "User-Agent": "KoulandCRM/1.0 (+platform logo)" },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, parsed).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return { response, url: parsed.toString() };
  }
  return null;
}

/** Outside production any host is allowed (local test sites); in production only public addresses. */
async function isPublicHost(hostname: string): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return true;
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return false;
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((entry) => entry.address);
  return addresses.length > 0 && addresses.every((address) => !isPrivateAddress(address));
}

export function isPrivateAddress(address: string): boolean {
  const v4 = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (isIP(v4) === 4) {
    const [a = 0, b = 0] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v6 = address.toLowerCase();
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

async function readText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    // The icons are declared in <head>: stop once it is over.
    if (/<\/head>/i.test(new TextDecoder().decode(value))) break;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function attribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? match[3])?.trim() : undefined;
}

function decodeEntities(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
