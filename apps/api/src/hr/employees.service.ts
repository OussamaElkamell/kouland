import { ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  DOCUMENT_MAX_BYTES,
  PHOTO_MAX_BYTES,
  type allowanceInputSchema,
  type BankAccount,
  type documentInputSchema,
  type EmployeeDetail,
  type EmployeeDocument,
  type employeeInputSchema,
  type employeeListQuerySchema,
  type EmployeeOptions,
  type EmployeeProfile,
  type EmployeeSummary,
  type EmploymentChange,
  type SalaryChange,
  type EmploymentEvent,
  type MyHr,
  type Page,
  type payChangeSchema,
  type PayDetails,
  type payDetailsInputSchema,
  type selfUpdateSchema,
  type statusChangeSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound } from "../common/prisma-errors";
import { decryptSecret, encryptSecret } from "../common/secrets";
import { textNumber } from "../notifications/notifications.service";
import { twilioSmsConfig } from "../phone/twilio";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { workspaceMembers } from "../workspace/members";
import {
  bad,
  decimal,
  documentMatches,
  EMPLOYEE_PROFILE_SELECT,
  EMPLOYEE_SUMMARY_SELECT,
  employeeRef,
  fullName,
  hasPayroll,
  imageType,
  toEmployeeProfile,
  toEmployeeSummary,
  type UploadedFileLike,
} from "./hr-common";
import { HrAuditService, type AuditAction } from "./hr-audit.service";
import { HrSettingsService } from "./hr-settings.service";

const DOCUMENT_SELECT = {
  id: true,
  name: true,
  category: true,
  fileName: true,
  mimeType: true,
  size: true,
  createdAt: true,
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeDocumentSelect;

const toDocument = ({ createdAt, ...row }: Prisma.EmployeeDocumentGetPayload<{ select: typeof DOCUMENT_SELECT }>): EmployeeDocument => ({ ...row, createdAt: createdAt.toISOString() });

/** What an edit can change and the history records, as display text. */
const TRACKED_SELECT = {
  firstName: true,
  middleName: true,
  lastName: true,
  jobTitle: true,
  employmentType: true,
  workArrangement: true,
  startDate: true,
  taxCountry: true,
  taxRegion: true,
  overtimeExempt: true,
  department: { select: { name: true } },
  manager: { select: { firstName: true, lastName: true } },
  schedule: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;
type Tracked = Prisma.EmployeeGetPayload<{ select: typeof TRACKED_SELECT }>;

function trackedValues(row: Tracked): Record<string, string | null> {
  return {
    legalName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" "),
    jobTitle: row.jobTitle,
    department: row.department?.name ?? null,
    manager: row.manager ? fullName(row.manager) : null,
    employmentType: row.employmentType,
    workArrangement: row.workArrangement,
    schedule: row.schedule?.name ?? null,
    startDate: row.startDate,
    taxJurisdiction: [row.taxCountry, row.taxRegion].filter(Boolean).join("-"),
    overtimeExempt: row.overtimeExempt ? "YES" : "NO",
  };
}

function diff(before: Record<string, string | null>, after: Record<string, string | null>): EmploymentChange[] {
  return Object.keys(after).flatMap((field) => ((before[field] ?? null) === (after[field] ?? null) ? [] : [{ field, from: before[field] ?? null, to: after[field] ?? null }]));
}

const today = () => new Date().toISOString().slice(0, 10);
const money = (value: number) => value.toFixed(2);

const EMPTY_PAY_DETAILS: PayDetails = {
  paymentMethod: "DIRECT_DEPOSIT",
  bankName: null,
  bankAccountType: null,
  bankLast4: null,
  filingStatus: "SINGLE",
  multipleJobs: false,
  dependentsAmount: 0,
  otherIncome: 0,
  deductionsAmount: 0,
  extraWithholding: 0,
  exempt: false,
  regionAllowances: 0,
  regionFilingStatus: null,
  regionDeductionAllowances: 0,
  regionExtra: 0,
  updatedAt: null,
};

/** Employee records, their history, pay details, photo and documents (HR), and the employee's own profile (My HR). */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HrSettingsService,
    private readonly log: HrAuditService,
  ) {}

  async list(query: z.output<typeof employeeListQuerySchema>): Promise<Page<EmployeeSummary>> {
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        query.view === "current" ? { status: { not: "TERMINATED" } } : query.view === "all" ? {} : { status: query.view },
        query.departmentId ? { departmentId: query.departmentId } : {},
        query.q
          ? {
              OR: [
                { firstName: { contains: query.q, mode: "insensitive" } },
                { lastName: { contains: query.q, mode: "insensitive" } },
                { preferredName: { contains: query.q, mode: "insensitive" } },
                { employeeNumber: { contains: query.q, mode: "insensitive" } },
                { jobTitle: { contains: query.q, mode: "insensitive" } },
                { workEmail: { contains: query.q, mode: "insensitive" } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employee.findMany({ where, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: EMPLOYEE_SUMMARY_SELECT }),
      this.prisma.employee.count({ where }),
    ]);
    return { items: rows.map(toEmployeeSummary), total, page: query.page, pageSize: query.pageSize };
  }

  /** Lists for the employee form: managers, departments, schedules, CRM accounts not linked yet. */
  async options(exceptEmployeeId?: string): Promise<EmployeeOptions> {
    const [employees, departments, schedules, accounts] = await this.prisma.$transaction([
      this.prisma.employee.findMany({ where: { status: { not: "TERMINATED" }, id: exceptEmployeeId ? { not: exceptEmployeeId } : undefined }, orderBy: { firstName: "asc" }, select: { id: true, firstName: true, lastName: true } }),
      this.prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      this.prisma.workSchedule.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      this.prisma.user.findMany({
        // Members of this workspace without an employee record here (or this employee's own account).
        where: {
          ...workspaceMembers(),
          OR: [{ employees: { none: { workspaceId: currentWorkspaceId() } } }, ...(exceptEmployeeId ? [{ employees: { some: { id: exceptEmployeeId } } }] : [])],
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true, email: true },
      }),
    ]);
    return { employees: employees.map(employeeRef), departments, schedules, accounts };
  }

  async get(user: AuthUser, id: string): Promise<EmployeeDetail> {
    const row = await this.prisma.employee.findUnique({
      where: { id },
      select: { ...EMPLOYEE_PROFILE_SELECT, notes: true, documents: { orderBy: { createdAt: "desc" }, select: DOCUMENT_SELECT } },
    });
    if (!row) throw notFound("Employee");
    return { ...toEmployeeProfile(row, hasPayroll(user, "VIEW")), notes: row.notes, documents: row.documents.map(toDocument) };
  }

  /** The signed-in person's own employee record (with their own pay), or null. */
  async mine(user: AuthUser): Promise<EmployeeProfile | null> {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: EMPLOYEE_PROFILE_SELECT });
    return row ? toEmployeeProfile(row, true) : null;
  }

  private async check(input: z.output<typeof employeeInputSchema>, id?: string): Promise<void> {
    if (input.departmentId && !(await this.prisma.department.count({ where: { id: input.departmentId } }))) throw bad("departmentId", "This department does not exist.");
    if (input.scheduleId && !(await this.prisma.workSchedule.count({ where: { id: input.scheduleId } }))) throw bad("scheduleId", "This schedule does not exist.");
    if (input.userId && !(await this.prisma.user.count({ where: { id: input.userId, ...workspaceMembers() } }))) throw bad("userId", "This account does not exist.");
    if (input.managerId) {
      if (input.managerId === id) throw bad("managerId", "An employee cannot be their own manager.");
      // Walk up the manager chain so nobody ends up managing themselves through others.
      let current: string | null = input.managerId;
      for (let depth = 0; current && depth < 50; depth++) {
        const found: { managerId: string | null } | null = await this.prisma.employee.findUnique({ where: { id: current }, select: { managerId: true } });
        if (!found) throw bad("managerId", "This manager does not exist.");
        if (id && found.managerId === id) throw bad("managerId", "This would make a loop of managers.");
        current = found.managerId;
      }
    }
  }

  /** The record's fields, without pay (set on creation or through changePay). */
  private recordData(input: z.output<typeof employeeInputSchema>) {
    const { payType: _t, payRate: _r, payFrequency: _f, ...data } = input;
    return data;
  }

  private linkTaken(error: unknown): never {
    if (isUniqueViolation(error, "userId")) throw new ConflictException({ statusCode: 409, message: "This account is already linked to another employee.", fieldErrors: { userId: ["taken"] } });
    throw error;
  }

  private async event(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    employeeId: string,
    kind: EmploymentEvent["kind"],
    effectiveDate: string,
    changes: EmploymentChange[],
    reason: string | null,
  ): Promise<void> {
    await tx.employmentEvent.create({
      data: { workspaceId: currentWorkspaceId(), employeeId, kind, effectiveDate, changes: changes as unknown as Prisma.InputJsonValue, reason, createdById: user.id, createdByName: user.name },
    });
  }

  private audit(user: AuthUser, employeeId: string, action: AuditAction, details?: Record<string, unknown>, tx?: Prisma.TransactionClient): Promise<void> {
    return this.log.log(user, action, { employeeId, details }, tx);
  }

  /**
   * A new employee, Active, with the next employee number. Pay is only taken from someone with Payroll edit access;
   * otherwise it starts empty (0) until Payroll sets it.
   */
  async create(user: AuthUser, input: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    await this.check(input);
    const { employeeNumberPrefix } = await this.settings.get();
    const canPay = hasPayroll(user, "EDIT");
    const pay = { payType: input.payType, payRate: canPay ? (input.payRate ?? 0) : 0, payFrequency: input.payFrequency };
    // Two people adding an employee at the same moment may pick the same number: try the next one.
    for (let attempt = 0; ; attempt++) {
      const last = await this.prisma.employee.aggregate({ _max: { employeeSeq: true } });
      const seq = (last._max.employeeSeq ?? 0) + 1 + attempt;
      try {
        const id = await this.prisma.$transaction(async (tx) => {
          const row = await tx.employee.create({
            data: { ...this.recordData(input), ...pay, overtimeExempt: input.overtimeExempt ?? input.payType === "SALARY", status: "ACTIVE", employeeSeq: seq, employeeNumber: `${employeeNumberPrefix}${String(seq).padStart(4, "0")}`, workspaceId: currentWorkspaceId() },
            select: { id: true, ...TRACKED_SELECT },
          });
          const hired = Object.entries(trackedValues(row)).flatMap(([field, to]) => (to ? [{ field, from: null, to }] : []));
          await this.event(tx, user, row.id, "HIRED", input.startDate, [...hired, { field: "status", from: null, to: "ACTIVE" }], null);
          if (canPay && pay.payRate > 0) {
            await this.event(tx, user, row.id, "PAY", input.startDate, [
              { field: "payType", from: null, to: pay.payType },
              { field: "payRate", from: null, to: money(pay.payRate) },
              { field: "payFrequency", from: null, to: pay.payFrequency },
            ], null);
          }
          await this.audit(user, row.id, "employee.created", undefined, tx);
          return row.id;
        });
        return this.get(user, id);
      } catch (error) {
        const numberTaken = isUniqueViolation(error, "employeeSeq") || isUniqueViolation(error, "employeeNumber");
        if (numberTaken && attempt < 5) continue;
        this.linkTaken(error);
      }
    }
  }

  /** Changes the record (not its status or pay); job changes are added to the history, effective today. */
  async update(user: AuthUser, id: string, input: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    const before = await this.prisma.employee.findUnique({ where: { id }, select: TRACKED_SELECT });
    if (!before) throw notFound("Employee");
    await this.check(input, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        const after = await tx.employee.update({ where: { id }, data: this.recordData(input), select: TRACKED_SELECT });
        const changes = diff(trackedValues(before), trackedValues(after));
        if (changes.length) await this.event(tx, user, id, "JOB", today(), changes, null);
      });
    } catch (error) {
      this.linkTaken(error);
    }
    return this.get(user, id);
  }

  /** Activate, put on leave, suspend or terminate. Terminating sets the end date; returning clears it. */
  async changeStatus(user: AuthUser, id: string, input: z.output<typeof statusChangeSchema>): Promise<EmployeeDetail> {
    const row = await this.prisma.employee.findUnique({ where: { id }, select: { status: true, startDate: true, endDate: true } });
    if (!row) throw notFound("Employee");
    if (row.status === input.status) throw bad("status", "The employee already has this status.", "unchanged");
    if (input.effectiveDate < row.startDate) throw bad("effectiveDate", "This is before the employee started.", "date");
    const endDate = input.status === "TERMINATED" ? input.effectiveDate : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { status: input.status, endDate } });
      const changes: EmploymentChange[] = [{ field: "status", from: row.status, to: input.status }];
      if ((row.endDate ?? null) !== endDate) changes.push({ field: "endDate", from: row.endDate, to: endDate });
      await this.event(tx, user, id, "STATUS", input.effectiveDate, changes, input.reason);
      await this.audit(user, id, "status.changed", { from: row.status, to: input.status, effectiveDate: input.effectiveDate }, tx);
    });
    return this.get(user, id);
  }

  /** A dated change of pay type, rate or frequency (Payroll edit). */
  async changePay(user: AuthUser, id: string, input: z.output<typeof payChangeSchema>): Promise<EmployeeDetail> {
    const row = await this.prisma.employee.findUnique({ where: { id }, select: { payType: true, payRate: true, payFrequency: true } });
    if (!row) throw notFound("Employee");
    const changes = diff(
      { payType: row.payType, payRate: money(decimal(row.payRate)), payFrequency: row.payFrequency },
      { payType: input.payType, payRate: money(input.payRate), payFrequency: input.payFrequency },
    );
    if (changes.length === 0) throw bad("payRate", "This is the current pay.", "unchanged");
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { payType: input.payType, payRate: input.payRate, payFrequency: input.payFrequency } });
      await this.event(tx, user, id, "PAY", input.effectiveDate, changes, input.reason);
      await this.audit(user, id, "pay.changed", { effectiveDate: input.effectiveDate }, tx);
    });
    return this.get(user, id);
  }

  /** Newest first; pay changes only with Payroll access. */
  async history(user: AuthUser, id: string): Promise<EmploymentEvent[]> {
    if (!(await this.prisma.employee.count({ where: { id } }))) throw notFound("Employee");
    const rows = await this.prisma.employmentEvent.findMany({
      where: { employeeId: id, ...(hasPayroll(user, "VIEW") ? {} : { kind: { not: "PAY" } }) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      effectiveDate: row.effectiveDate,
      changes: row.changes as unknown as EmploymentChange[],
      reason: row.reason,
      createdBy: row.createdByName,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** The signed-in person's pay over time, newest first, without HR's reasons. */
  async salaryHistory(user: AuthUser): Promise<SalaryChange[]> {
    const employee = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, payType: true, payRate: true, payFrequency: true, currency: true, startDate: true } });
    if (!employee) throw notFound("Employee");
    const events = await this.prisma.employmentEvent.findMany({ where: { employeeId: employee.id, kind: "PAY" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    // Each event lists only what changed, so the pay is followed back from today's.
    const pay: Record<string, string> = { payType: employee.payType, payRate: String(decimal(employee.payRate)), payFrequency: employee.payFrequency };
    const out: SalaryChange[] = [];
    const row = (id: string, effectiveDate: string) =>
      out.push({ id, effectiveDate, payType: pay.payType as SalaryChange["payType"], payRate: Number(pay.payRate), payFrequency: pay.payFrequency as SalaryChange["payFrequency"], currency: employee.currency });
    let known = true;
    for (const e of events) {
      row(e.id, e.effectiveDate);
      for (const c of e.changes as unknown as EmploymentChange[]) {
        if (c.from === null) known = false;
        else pay[c.field] = c.from;
      }
    }
    // Employees from before the history was kept: their first known pay, from their start date.
    if (known && Number(pay.payRate) > 0) row("start", employee.startDate);
    return out;
  }

  /** The employee changes their own contact details, address and emergency contact. */
  async updateMine(user: AuthUser, input: z.output<typeof selfUpdateSchema>): Promise<EmployeeProfile> {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (!row) throw notFound("Employee");
    await this.prisma.employee.update({ where: { id: row.id }, data: input });
    return (await this.mine(user))!;
  }

  /** Text messages: null while they are not set up on the server. `phone`: they have a number texts can reach. */
  async smsAlerts(user: AuthUser): Promise<MyHr["smsAlerts"]> {
    if (!twilioSmsConfig()) return null;
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { smsAlertsAt: true, phone: true, taxCountry: true } });
    return row ? { on: row.smsAlertsAt !== null, phone: textNumber(row.phone, row.taxCountry) !== null } : null;
  }

  /** The employee turns HR text messages on or off for themselves; nobody else can do it for them. */
  async setSmsAlerts(user: AuthUser, on: boolean): Promise<void> {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, phone: true, taxCountry: true, smsAlertsAt: true } });
    if (!row) throw notFound("Employee");
    if (on && !textNumber(row.phone, row.taxCountry)) throw bad("phone", "Add a phone number with its country code first.");
    if (on === (row.smsAlertsAt !== null)) return;
    await this.prisma.employee.update({ where: { id: row.id }, data: { smsAlertsAt: on ? new Date() : null } });
    await this.audit(user, row.id, "sms.changed", { on });
  }

  /** Deletes the record with its documents, time off, history and payslips (MANAGE). Prefer terminating. */
  async remove(user: AuthUser, id: string): Promise<void> {
    const row = await this.prisma.employee.findUnique({ where: { id }, select: { employeeNumber: true, firstName: true, lastName: true } });
    if (!row) throw notFound("Employee");
    await this.prisma.employee.delete({ where: { id } });
    await this.audit(user, id, "employee.removed", { name: fullName(row), number: row.employeeNumber });
  }

  /**
   * People the person manages, directly or through others, and everyone in the departments they head (not
   * themselves, not people who left).
   */
  async team(user: AuthUser): Promise<EmployeeSummary[]> {
    const me = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, headOf: { select: { id: true } } } });
    if (!me) return [];
    const ids = new Set<string>();
    let level = [me.id];
    for (let depth = 0; level.length && depth < 20; depth++) {
      const reports = await this.prisma.employee.findMany({ where: { managerId: { in: level } }, select: { id: true } });
      level = reports.map((r) => r.id).filter((id) => id !== me.id && !ids.has(id));
      level.forEach((id) => ids.add(id));
    }
    const rows = await this.prisma.employee.findMany({
      where: {
        status: { not: "TERMINATED" },
        id: { not: me.id },
        OR: [{ id: { in: [...ids] } }, ...(me.headOf.length ? [{ departmentId: { in: me.headOf.map((d) => d.id) } }] : [])],
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: EMPLOYEE_SUMMARY_SELECT,
    });
    return rows.map(toEmployeeSummary);
  }

  // ---- Pay details (Payroll access) ----

  private async exists(id: string): Promise<void> {
    if (!(await this.prisma.employee.count({ where: { id } }))) throw notFound("Employee");
  }

  async payDetails(id: string): Promise<PayDetails> {
    await this.exists(id);
    const row = await this.prisma.employeePayDetails.findUnique({ where: { employeeId: id } });
    if (!row) return EMPTY_PAY_DETAILS;
    return {
      paymentMethod: row.paymentMethod,
      bankName: row.bankName,
      bankAccountType: row.bankAccountType === "CHECKING" || row.bankAccountType === "SAVINGS" ? row.bankAccountType : null,
      bankLast4: row.bankEnc ? row.bankLast4 : null,
      filingStatus: row.filingStatus,
      multipleJobs: row.multipleJobs,
      dependentsAmount: decimal(row.dependentsAmount),
      otherIncome: decimal(row.otherIncome),
      deductionsAmount: decimal(row.deductionsAmount),
      extraWithholding: decimal(row.extraWithholding),
      exempt: row.exempt,
      regionAllowances: row.regionAllowances,
      regionExtra: decimal(row.regionExtra),
      regionFilingStatus: row.regionFilingStatus,
      regionDeductionAllowances: row.regionDeductionAllowances,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async updatePayDetails(user: AuthUser, id: string, input: z.output<typeof payDetailsInputSchema>): Promise<PayDetails> {
    await this.exists(id);
    const { bank, ...fields } = input;
    const bankData =
      bank === undefined
        ? {}
        : bank === null
          ? { bankEnc: null, bankLast4: null }
          : { bankEnc: encryptSecret(JSON.stringify(bank)), bankLast4: bank.accountNumber.slice(-4) };
    const data = { ...fields, ...bankData, updatedById: user.id };
    await this.prisma.$transaction(async (tx) => {
      await tx.employeePayDetails.upsert({ where: { employeeId: id }, create: { employeeId: id, ...data }, update: data });
      await this.audit(user, id, "payDetails.updated", { bank: bank === undefined ? "unchanged" : bank === null ? "removed" : "changed" }, tx);
    });
    return this.payDetails(id);
  }

  /** The bank account in full, for paying the employee. Every look is recorded. */
  async revealBank(user: AuthUser, id: string): Promise<BankAccount> {
    await this.exists(id);
    const row = await this.prisma.employeePayDetails.findUnique({ where: { employeeId: id }, select: { bankEnc: true } });
    if (!row?.bankEnc) throw notFound("Bank account");
    await this.audit(user, id, "bank.viewed");
    return JSON.parse(decryptSecret(row.bankEnc)) as BankAccount;
  }

  // ---- Profile photo ----

  async setPhoto(user: AuthUser, id: string, file: UploadedFileLike | undefined): Promise<void> {
    await this.exists(id);
    if (!file || file.size === 0) throw bad("file", "Choose a photo.", "required");
    if (file.size > PHOTO_MAX_BYTES) throw bad("file", "The photo must be 2 MB or smaller.", "tooLarge");
    const mimeType = imageType(file.buffer);
    if (!mimeType) throw bad("file", "The photo must be a JPEG, PNG or WebP image.", "wrongType");
    const data = Uint8Array.from(file.buffer);
    await this.prisma.employeePhoto.upsert({ where: { employeeId: id }, create: { employeeId: id, mimeType, data }, update: { mimeType, data } });
    await this.audit(user, id, "photo.updated");
  }

  async removePhoto(user: AuthUser, id: string): Promise<void> {
    await this.exists(id);
    const { count } = await this.prisma.employeePhoto.deleteMany({ where: { employeeId: id } });
    if (count === 0) throw notFound("Photo");
    await this.audit(user, id, "photo.removed");
  }

  /** The photo of an employee in this workspace (the caller checks who may see it). */
  async photo(id: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    await this.exists(id);
    const row = await this.prisma.employeePhoto.findUnique({ where: { employeeId: id }, select: { mimeType: true, data: true } });
    if (!row) throw notFound("Photo");
    return { fileName: `photo.${row.mimeType.split("/")[1]}`, mimeType: row.mimeType, data: Buffer.from(row.data) };
  }

  /** The signed-in person's own photo, or a team member's for their manager or department head. */
  async photoFor(user: AuthUser, id: string | null): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const me = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (!me) throw notFound("Employee");
    if (id && id !== me.id && !(await this.team(user)).some((member) => member.id === id)) throw new ForbiddenException("You cannot see this photo.");
    return this.photo(id ?? me.id);
  }

  // ---- Documents ----

  async addDocument(user: AuthUser, employeeId: string, input: z.output<typeof documentInputSchema>, file: UploadedFileLike | undefined): Promise<EmployeeDocument> {
    await this.exists(employeeId);
    if (!file || file.size === 0) throw bad("file", "Choose a file.", "required");
    if (file.size > DOCUMENT_MAX_BYTES) throw bad("file", "The file must be 10 MB or smaller.", "tooLarge");
    if (!documentMatches(file)) throw bad("file", "The file must be a PDF, an image (PNG, JPEG) or a Word document.", "wrongType");
    const row = await this.prisma.employeeDocument.create({
      data: { employeeId, name: input.name, category: input.category, fileName: file.originalname.slice(0, 200), mimeType: file.mimetype, size: file.size, data: Uint8Array.from(file.buffer), uploadedById: user.id },
      select: DOCUMENT_SELECT,
    });
    await this.audit(user, employeeId, "document.added", { name: row.name, category: row.category });
    return toDocument(row);
  }

  async documentFile(employeeId: string, documentId: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    await this.exists(employeeId);
    const row = await this.prisma.employeeDocument.findFirst({ where: { id: documentId, employeeId }, select: { fileName: true, mimeType: true, data: true } });
    if (!row) throw notFound("Document");
    return { fileName: row.fileName, mimeType: row.mimeType, data: Buffer.from(row.data) };
  }

  async removeDocument(user: AuthUser, employeeId: string, documentId: string): Promise<void> {
    await this.exists(employeeId);
    const row = await this.prisma.employeeDocument.findFirst({ where: { id: documentId, employeeId }, select: { name: true, category: true } });
    if (!row) throw notFound("Document");
    await this.prisma.employeeDocument.deleteMany({ where: { id: documentId, employeeId } });
    await this.audit(user, employeeId, "document.removed", row);
  }

  // ---- Time off allowances ----

  async setAllowance(employeeId: string, input: z.output<typeof allowanceInputSchema>): Promise<void> {
    await this.exists(employeeId);
    if (!(await this.prisma.leaveType.count({ where: { id: input.leaveTypeId } }))) throw bad("leaveTypeId", "This type of time off does not exist.");
    const key = { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: input.leaveTypeId, year: input.year } };
    await this.prisma.leaveAllowance.upsert({ where: key, create: { employeeId, leaveTypeId: input.leaveTypeId, year: input.year, days: input.days }, update: { days: input.days } });
  }
}
