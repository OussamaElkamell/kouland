import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { levelAllows, type AccessLevel, type EmployeeProfile, type EmployeeSummary } from "@kouland/contracts";
import type { AuthUser } from "../auth/auth-user";

/** HR access at this level (administrators always). */
export function hasHr(user: AuthUser, level: AccessLevel): boolean {
  return user.role === "ADMIN" || levelAllows(user.access.HR, level);
}

export function bad(field: string, message: string, code = "invalid"): BadRequestException {
  return new BadRequestException({ statusCode: 400, message, fieldErrors: { [field]: [code] } });
}

export const decimal = (value: Prisma.Decimal | null | undefined): number => (value ? value.toNumber() : 0);
export const round2 = (value: number) => Math.round(value * 100) / 100;

export const EMPLOYEE_SUMMARY_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  jobTitle: true,
  workEmail: true,
  employmentType: true,
  status: true,
  startDate: true,
  department: { select: { id: true, name: true } },
  manager: { select: { id: true, firstName: true, lastName: true } },
  user: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeSelect;

export const EMPLOYEE_PROFILE_SELECT = {
  ...EMPLOYEE_SUMMARY_SELECT,
  personalEmail: true,
  phone: true,
  endDate: true,
  dateOfBirth: true,
  payType: true,
  payRate: true,
  payFrequency: true,
  currency: true,
  addressLine: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  emergencyName: true,
  emergencyPhone: true,
  emergencyRelation: true,
  reports: { where: { status: { not: "TERMINATED" } }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: "asc" } },
} satisfies Prisma.EmployeeSelect;

type SummaryRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_SUMMARY_SELECT }>;
type ProfileRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_PROFILE_SELECT }>;

export const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();
export const employeeRef = (e: { id: string; firstName: string; lastName: string }) => ({ id: e.id, name: fullName(e) });

export function toEmployeeSummary(row: SummaryRow): EmployeeSummary {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    name: fullName(row),
    jobTitle: row.jobTitle,
    workEmail: row.workEmail,
    department: row.department,
    manager: row.manager ? employeeRef(row.manager) : null,
    employmentType: row.employmentType,
    status: row.status,
    startDate: row.startDate,
    user: row.user,
  };
}

export function toEmployeeProfile(row: ProfileRow): EmployeeProfile {
  return {
    ...toEmployeeSummary(row),
    personalEmail: row.personalEmail,
    phone: row.phone,
    endDate: row.endDate,
    dateOfBirth: row.dateOfBirth,
    payType: row.payType,
    payRate: decimal(row.payRate),
    payFrequency: row.payFrequency,
    currency: row.currency,
    addressLine: row.addressLine,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    country: row.country,
    emergencyName: row.emergencyName,
    emergencyPhone: row.emergencyPhone,
    emergencyRelation: row.emergencyRelation,
    reports: row.reports.map(employeeRef),
  };
}

/** The first bytes of each accepted document type, so a renamed file of another type is refused. */
const SIGNATURES: Record<string, number[]> = {
  "application/pdf": [0x25, 0x50, 0x44, 0x46],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/jpeg": [0xff, 0xd8, 0xff],
  "application/msword": [0xd0, 0xcf, 0x11, 0xe0],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [0x50, 0x4b, 0x03, 0x04],
};

export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export function documentMatches(file: UploadedFileLike): boolean {
  const signature = SIGNATURES[file.mimetype];
  return Boolean(signature) && signature!.every((byte, i) => file.buffer[i] === byte);
}
