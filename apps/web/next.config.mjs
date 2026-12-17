import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * Optional: forward /backend/* to the API, so the browser only talks to the website's own address. Needed when the
 * website and the API are on two *.up.railway.app addresses: browsers treat those as two different sites and would
 * not keep the CRM signed in. Set API_PROXY_TARGET (the API root without /api, e.g. http://api.railway.internal:8080)
 * and NEXT_PUBLIC_API_URL=/backend/api before the build. Leave it unset when the API is on api.kouland.com.
 */
const apiProxyTarget = process.env.API_PROXY_TARGET?.replace(/\/+$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return apiProxyTarget ? [{ source: "/backend/:path*", destination: `${apiProxyTarget}/:path*` }] : [];
  },
  /** On the CRM's own address (crm.…), everything that is not the CRM opens it; the website stays on the main address. */
  async redirects() {
    return [
      {
        source: "/:path((?!admin|backend|_next|_vercel|.*\\..*).*)",
        has: [{ type: "host", value: "crm\\..+" }],
        destination: "/admin",
        permanent: false,
      },
    ];
  },
  reactStrictMode: true,
  poweredByHeader: false,
  /**
   * Security headers on every page: no framing by other sites (protects the CRM from clickjacking), no MIME sniffing,
   * a short referrer, HTTPS remembered by browsers, and only the microphone (CRM calls in the browser), the camera and
   * the location (the time clock) allowed.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), payment=(), microphone=(self)" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
  // @kouland/ui ships TypeScript source, so Next compiles it with the app.
  transpilePackages: ["@kouland/ui"],
  // Website photos come from Unsplash's CDN (see src/content/images.ts), which also resizes them: the loader asks it
  // for each width, so no image server is needed (Cloudflare Workers has none).
  images: {
    loader: "custom",
    loaderFile: "./src/lib/image-loader.ts",
    remotePatterns: [{ protocol: "https", hostname: "images.unsplash.com" }],
  },
};

export default withNextIntl(nextConfig);
