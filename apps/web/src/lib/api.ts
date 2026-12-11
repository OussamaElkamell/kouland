import { createApiClient } from "@kouland/api-client";
import { crmWorkspace, unpinWorkspace } from "@/admin/workspace";

/** The one API client for the website and the CRM. The frontend never talks to the database directly. */
export const api = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100/api",
  // Each CRM tab works in its own workspace.
  workspace: crmWorkspace,
  // The tab's workspace was archived or the account left it: start again in the account's default workspace.
  onWorkspaceUnavailable: () => {
    unpinWorkspace();
    if (typeof window !== "undefined") window.location.assign("/admin");
  },
});
