import { ConflictException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  DOCUMENT_MAX_BYTES,
  type allowanceInputSchema,
  type documentInputSchema,
  type EmployeeDetail,
  type EmployeeDocument,
  type employeeInputSchema,
  type employeeListQuerySchema,
  type EmployeeOptions,
  type EmployeeProfile,
  type EmployeeSummary,
  type Page,
  type selfUpdateSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { bad, documentMatches, EMPLOYEE_PROFILE_SELECT, EMPLOYEE_SUMMARY_SELECT, employeeRef, toEmployeeProfile, toEmployeeSummary, type UploadedFileLike } from "./hr-common";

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

/** Employee records and their documents (HR), and the employee's own profile (My HR). */
@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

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

  /** Lists for the employee form: managers, departments, CRM accounts not linked yet. */
  async options(exceptEmployeeId?: string): Promise<EmployeeOptions> {
    const [employees, departments, accounts] = await this.prisma.$transaction([
      this.prisma.employee.findMany({ where: { status: { not: "TERMINATED" }, id: exceptEmployeeId ? { not: exceptEmployeeId } : undefined }, orderBy: { firstName: "asc" }, select: { id: true, firstName: true, lastName: true } }),
      this.prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      this.prisma.user.findMany({
        where: { isActive: true, OR: [{ employee: null }, ...(exceptEmployeeId ? [{ employee: { id: exceptEmployeeId } }] : [])] },
        orderBy: { name: "asc" },
        select: { id: true, name: true, email: true },
      }),
    ]);
    return { employees: employees.map(employeeRef), departments, accounts };
  }

  async get(id: string): Promise<EmployeeDetail> {
    const row = await this.prisma.employee.findUnique({
      where: { id },
      select: { ...EMPLOYEE_PROFILE_SELECT, notes: true, documents: { orderBy: { createdAt: "desc" }, select: DOCUMENT_SELECT } },
    });
    if (!row) throw notFound("Employee");
    return { ...toEmployeeProfile(row), notes: row.notes, documents: row.documents.map(toDocument) };
  }

  /** The signed-in person's own employee record, or null. */
  async mine(user: AuthUser): Promise<EmployeeProfile | null> {
    const row = await this.prisma.employee.findUnique({ where: { userId: user.id }, select: EMPLOYEE_PROFILE_SELECT });
    return row ? toEmployeeProfile(row) : null;
  }

  private async check(input: z.output<typeof employeeInputSchema>, id?: string): Promise<void> {
    if (input.departmentId && !(await this.prisma.department.count({ where: { id: input.departmentId } }))) throw bad("departmentId", "This department does not exist.");
    if (input.userId && !(await this.prisma.user.count({ where: { id: input.userId } }))) throw bad("userId", "This account does not exist.");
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

  private data(input: z.output<typeof employeeInputSchema>) {
    return { ...input, payRate: input.payRate };
  }

  async create(input: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    await this.check(input);
    try {
      const row = await this.prisma.employee.create({ data: this.data(input), select: { id: true } });
      return this.get(row.id);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ statusCode: 409, message: "This account is already linked to another employee.", fieldErrors: { userId: ["taken"] } });
      throw error;
    }
  }

  async update(id: string, input: z.output<typeof employeeInputSchema>): Promise<EmployeeDetail> {
    if (!(await this.prisma.employee.count({ where: { id } }))) throw notFound("Employee");
    await this.check(input, id);
    try {
      await this.prisma.employee.update({ where: { id }, data: this.data(input) });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ statusCode: 409, message: "This account is already linked to another employee.", fieldErrors: { userId: ["taken"] } });
      throw error;
    }
    return this.get(id);
  }

  /** The employee changes their own contact details, address and emergency contact. */
  async updateMine(user: AuthUser, input: z.output<typeof selfUpdateSchema>): Promise<EmployeeProfile> {
    const row = await this.prisma.employee.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!row) throw notFound("Employee");
    await this.prisma.employee.update({ where: { id: row.id }, data: input });
    return (await this.mine(user))!;
  }

  /** Deletes the record with its documents, time off and payslips (MANAGE). Prefer setting the status to Terminated. */
  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.employee.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Employee");
  }

  // ---- Documents ----

  async addDocument(user: AuthUser, employeeId: string, input: z.output<typeof documentInputSchema>, file: UploadedFileLike | undefined): Promise<EmployeeDocument> {
    if (!(await this.prisma.employee.count({ where: { id: employeeId } }))) throw notFound("Employee");
    if (!file || file.size === 0) throw bad("file", "Choose a file.", "required");
    if (file.size > DOCUMENT_MAX_BYTES) throw bad("file", "The file must be 10 MB or smaller.", "tooLarge");
    if (!documentMatches(file)) throw bad("file", "The file must be a PDF, an image (PNG, JPEG) or a Word document.", "wrongType");
    const row = await this.prisma.employeeDocument.create({
      data: { employeeId, name: input.name, category: input.category, fileName: file.originalname.slice(0, 200), mimeType: file.mimetype, size: file.size, data: Uint8Array.from(file.buffer), uploadedById: user.id },
      select: DOCUMENT_SELECT,
    });
    return toDocument(row);
  }

  async documentFile(employeeId: string, documentId: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const row = await this.prisma.employeeDocument.findFirst({ where: { id: documentId, employeeId }, select: { fileName: true, mimeType: true, data: true } });
    if (!row) throw notFound("Document");
    return { fileName: row.fileName, mimeType: row.mimeType, data: Buffer.from(row.data) };
  }

  async removeDocument(employeeId: string, documentId: string): Promise<void> {
    const { count } = await this.prisma.employeeDocument.deleteMany({ where: { id: documentId, employeeId } });
    if (count === 0) throw notFound("Document");
  }

  // ---- Time off allowances ----

  async setAllowance(employeeId: string, input: z.output<typeof allowanceInputSchema>): Promise<void> {
    if (!(await this.prisma.employee.count({ where: { id: employeeId } }))) throw notFound("Employee");
    if (!(await this.prisma.leaveType.count({ where: { id: input.leaveTypeId } }))) throw bad("leaveTypeId", "This type of time off does not exist.");
    const key = { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: input.leaveTypeId, year: input.year } };
    await this.prisma.leaveAllowance.upsert({ where: key, create: { employeeId, leaveTypeId: input.leaveTypeId, year: input.year, days: input.days }, update: { days: input.days } });
  }
}
