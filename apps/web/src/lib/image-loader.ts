/**
 * next/image loader that needs no image server, so the website runs the same on Cloudflare Workers, on Node and in
 * development:
 * - Unsplash photos are resized by Unsplash's own CDN (`w`, `h`, `q` in the address), keeping the crop's ratio.
 * - Our own files in /public are small and served as they are (the `w` only satisfies next/image's width check).
 */
export default function imageLoader({ src, width, quality }: { src: string; width: number; quality?: number }): string {
  if (src.startsWith("https://images.unsplash.com/")) {
    const url = new URL(src);
    const w = Number(url.searchParams.get("w"));
    const h = Number(url.searchParams.get("h"));
    url.searchParams.set("w", String(width));
    if (w > 0 && h > 0) url.searchParams.set("h", String(Math.round((width * h) / w)));
    url.searchParams.set("q", String(quality ?? 75));
    return url.toString();
  }
  return `${src}${src.includes("?") ? "&" : "?"}w=${width}`;
}
