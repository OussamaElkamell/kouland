import { runInWorkspace, runUnscoped, workspaceState } from "./context";

/** Like a Prisma query: does nothing until `then` is called, and reads the workspace at that moment. */
function lazyQuery() {
  return { then: (resolve: (value: unknown) => void) => resolve(workspaceState() ?? null) };
}

describe("workspace context", () => {
  it("runs a lazy query returned unawaited inside the workspace", async () => {
    expect(await runInWorkspace("w1", () => lazyQuery())).toEqual({ workspaceId: "w1" });
  });

  it("runs a lazy query returned unawaited across workspaces", async () => {
    expect(await runUnscoped(() => lazyQuery())).toEqual({ unscoped: true });
  });

  it("does not leak the workspace to code after it", async () => {
    await runInWorkspace("w1", async () => undefined);
    expect(workspaceState()).toBeUndefined();
  });
});
