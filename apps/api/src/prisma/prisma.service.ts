import { Injectable, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { SCOPED_MODELS, workspaceState } from "../workspace/context";

/** Operations whose `where` is limited to the current workspace. */
const FILTERED = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

type Data = Record<string, unknown> & { workspaceId?: unknown; workspace?: { connect?: { id?: unknown } } };

function checkData(model: string, data: Data | undefined, workspaceId: string): void {
  if (!data) return;
  const given = data.workspaceId ?? data.workspace?.connect?.id;
  if (given === undefined) data.workspaceId = workspaceId;
  else if (given !== workspaceId) throw new Error(`${model}: refused to write into another workspace.`);
}

/**
 * Keeps every workspace's data apart. On a business table (SCOPED_MODELS) every read, change and delete is limited
 * to the current workspace, and a create into another workspace is refused, so a missing filter in a service can
 * never show or change another business's data. Queries outside any workspace fail, except inside runUnscoped().
 */
export function withWorkspaces(client: PrismaClient) {
  return client.$extends({
    name: "workspaces",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!SCOPED_MODELS.has(model)) return query(args);
          const state = workspaceState();
          if (state?.unscoped) return query(args);
          const workspaceId = state?.workspaceId;
          if (!workspaceId) throw new Error(`${model}.${operation} was called outside a workspace.`);
          const a = args as { where?: Record<string, unknown>; data?: Data | Data[]; create?: Data };
          if (FILTERED.has(operation)) a.where = { ...(a.where ?? {}), workspaceId };
          if (operation === "create") checkData(model, a.data as Data, workspaceId);
          if (operation === "createMany" || operation === "createManyAndReturn") {
            for (const row of Array.isArray(a.data) ? a.data : [a.data]) checkData(model, row as Data, workspaceId);
          }
          if (operation === "upsert") checkData(model, a.create, workspaceId);
          return query(args);
        },
      },
    },
  });
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    super();
    // Nest injects the extended client; it keeps PrismaClient's API, so services use it unchanged.
    return withWorkspaces(this) as unknown as PrismaService;
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }
}
