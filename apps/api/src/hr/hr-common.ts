import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { Response } from "express";
import { levelAllows, type AccessLevel, type EmployeeProfile, type EmployeeSummary } from "@kouland/contracts";
import type { AuthUser } from "../auth/auth-user";

/** HR access at this level (administrators always). */
export function hasHr(user: AuthUser, level: AccessLevel): boolean {
  return user.role === "ADMIN" || levelAllows(user.access.HR, level);
}

/** Payroll access at this level: pay, bank and tax details, pay runs (administrators always). */
export function hasPayroll(user: AuthUser, level: AccessLevel): boolean {
  return user.role === "ADMIN" || levelAllows(user.access.PAYROLL, level);
}

export function bad(field: string, message: string, code = "invalid"): BadRequestException {
  return new BadRequestException({ statusCode: 400, message, fieldErrors: { [field]: [code] } });
}

export const decimal = (value: Prisma.Decimal | null | undefined): number => (value ? value.toNumber() : 0);
export const round2 = (value: number) => Math.round(value * 100) / 100;

export const EMPLOYEE_SUMMARY_SELECT = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  preferredName: true,
  jobTitle: true,
  workArrangement: true,
  photo: { select: { updatedAt: true } },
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
  middleName: true,
  schedule: { select: { id: true, name: true } },
  taxCountry: true,
  taxRegion: true,
  personalEmail: true,
  phone: true,
  endDate: true,
  dateOfBirth: true,
  payType: true,
  payRate: true,
  payFrequency: true,
  overtimeExempt: true,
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
    employeeNumber: row.employeeNumber,
    firstName: row.firstName,
    lastName: row.lastName,
    preferredName: row.preferredName,
    name: fullName(row),
    jobTitle: row.jobTitle,
    workArrangement: row.workArrangement,
    hasPhoto: row.photo !== null,
    workEmail: row.workEmail,
    department: row.department,
    manager: row.manager ? employeeRef(row.manager) : null,
    employmentType: row.employmentType,
    status: row.status,
    startDate: row.startDate,
    user: row.user,
  };
}

/** `showPay`: false hides the salary (people without Payroll access). */
export function toEmployeeProfile(row: ProfileRow, showPay: boolean): EmployeeProfile {
  return {
    ...toEmployeeSummary(row),
    middleName: row.middleName,
    personalEmail: row.personalEmail,
    phone: row.phone,
    endDate: row.endDate,
    dateOfBirth: row.dateOfBirth,
    schedule: row.schedule,
    taxCountry: row.taxCountry,
    taxRegion: row.taxRegion,
    payType: showPay ? row.payType : null,
    payRate: showPay ? decimal(row.payRate) : null,
    payFrequency: showPay ? row.payFrequency : null,
    overtimeExempt: row.overtimeExempt,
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

/** Image types accepted for profile photos (and later attendance photos), checked by their first bytes. */
const IMAGE_SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

/** The image's real type from its first bytes, or null when it is not a JPEG, PNG or WebP. */
export function imageType(buffer: Buffer): string | null {
  return Object.entries(IMAGE_SIGNATURES).find(([, matches]) => buffer.length > 12 && matches(buffer))?.[0] ?? null;
}

export function documentMatches(file: UploadedFileLike): boolean {
  const signature = SIGNATURES[file.mimetype];
  return Boolean(signature) && signature!.every((byte, i) => file.buffer[i] === byte);
}

/** Sends a stored file to the browser, never cached. */
export function sendFile(res: Response, file: { fileName: string; mimeType: string; data: Buffer }, download: boolean): void {
  const name = file.fileName.replace(/[\r\n"]/g, "");
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Length", String(file.data.length));
  res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(file.data);
}
