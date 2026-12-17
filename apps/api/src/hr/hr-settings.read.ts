import { hrSettingsSchema, type HrSettings } from "@kouland/contracts";
import type { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";

export const HR_SETTINGS_KEY = "hr.settings";

/** The workspace's HR settings, with defaults for whatever was never set. Also used by notifications. */
export async function readHrSettings(prisma: PrismaService): Promise<HrSettings> {
  const row = await prisma.setting.findUnique({ where: { workspaceId_key: { workspaceId: currentWorkspaceId(), key: HR_SETTINGS_KEY } } });
  let stored: unknown = {};
  try {
    stored = row ? JSON.parse(row.value) : {};
  } catch {
    stored = {};
  }
  const parsed = hrSettingsSchema.safeParse(stored);
  return parsed.success ? parsed.data : hrSettingsSchema.parse({});
}
