import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The workspace the current request or job works in. Every request gets an empty store (see main.ts); the CRM guard
 * fills it from the signed-in member's workspace, and public routes (webhooks, website forms) fill it from the
 * record they concern. The database layer (prisma.service.ts) reads it for every query on a business table.
 */
interface WorkspaceStore {
  workspaceId?: string;
  /** Set only by runUnscoped: the code deliberately reads across workspaces (to find which one a record is in). */
  unscoped?: boolean;
}

const storage = new AsyncLocalStorage<WorkspaceStore>();

/** Business tables: each row belongs to one workspace. Other tables (accounts, sessions…) are shared. */
export const SCOPED_MODELS = new Set([
  "ContactMessage",
  "PhoneNumber",
  "JobApplication",
  "Platform",
  "Customer",
  "Contact",
  "Opportunity",
  "Proposal",
  "Activity",
  "Department",
  "Ticket",
  "Task",
  "Appointment",
  "Notification",
  "PlatformEvent",
  "EmailInbox",
  "Call",
  "SmsMessage",
  "Setting",
  "Employee",
  "WorkSchedule",
  "EmploymentEvent",
  "HrAuditLog",
  "HrAlertSent",
  "AttendanceEvent",
  "AttendanceCorrection",
  "WorkLocation",
  "BreakPolicy",
  "OvertimeRule",
  "Timesheet", "PayItemType", "EmployeePayItem", "TaxRule",
  "Paystub",
  "ReimbursementRequest",
  "Announcement",
  "LeaveType",
  "LeaveRequest",
  "PayRun",
  "Payslip",
  "Payment",
  "GithubInstallation",
  "GithubRepoLink",
  "GithubAction",
]);

export class NoWorkspaceError extends Error {}

/** Starts an empty store for a request; the guard or the route then chooses the workspace. */
export function runRequest<T>(fn: () => T): T {
  return storage.run({}, fn);
}

/**
 * Prisma queries are lazy: `prisma.x.findMany()` runs only when awaited. Awaiting inside the store makes the query
 * run in it; returning the query unawaited would run it later, in the caller's store.
 */
function runIn<T>(store: WorkspaceStore, fn: () => T | PromiseLike<T>): Promise<T> {
  return storage.run(store, async () => await fn());
}

/** Runs `fn` inside a workspace (background jobs, webhooks): every query is limited to it. */
export function runInWorkspace<T>(workspaceId: string, fn: () => T | PromiseLike<T>): Promise<T> {
  return runIn({ workspaceId }, fn);
}

/** Runs `fn` across every workspace. Only to find which workspace a record belongs to, or for jobs that then call runInWorkspace. */
export function runUnscoped<T>(fn: () => T | PromiseLike<T>): Promise<T> {
  return runIn({ unscoped: true }, fn);
}

/** Chooses the workspace for the rest of the current request. */
export function enterWorkspace(workspaceId: string): void {
  const store = storage.getStore();
  if (!store) throw new Error("enterWorkspace called outside a request");
  store.workspaceId = workspaceId;
}

/** The current workspace; throws when there is none (a bug: the caller forgot to choose one). */
export function currentWorkspaceId(): string {
  const id = storage.getStore()?.workspaceId;
  if (!id) throw new NoWorkspaceError("No workspace chosen for this request.");
  return id;
}

export function workspaceState(): WorkspaceStore | undefined {
  return storage.getStore();
}
