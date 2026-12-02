import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// The website on Cloudflare Workers (see DEPLOY.md). No incremental cache: no page uses ISR or revalidate.
export default defineCloudflareConfig();
