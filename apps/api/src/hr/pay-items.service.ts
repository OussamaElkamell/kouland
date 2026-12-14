import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  CALIFORNIA_TAX,
  DEFAULT_PRETAX,
  DEDUCTION_CATEGORIES,
  EARNING_CATEGORIES,
  FEDERAL_TAX,
  FICA,
  type EmployeePayItem,
  type employeePayItemInputSchema,
  type PayItemType,
  type payItemTypeInputSchema,
  type PretaxKind,
  type TaxRule,
  type taxRuleInputSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import { notFound } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { bad, decimal } from "./hr-common";
import type { OwnTaxRule } from "./payroll-tax";

type TypeRow = { id: string; kind: string; category: string; name: string | null; taxable: boolean; pretax: string; isActive: boolean };

export const toPayItemType = (t: TypeRow): PayItemType => ({
  id: t.id,
  kind: t.kind === "DEDUCTION" ? "DEDUCTION" : "EARNING",
  category: t.category,
  name: t.name,
  taxable: t.taxable,
  pretax: (t.pretax as PretaxKind) ?? "NONE",
  isActive: t.isActive,
});

const ITEM_INCLUDE = { type: true } satisfies Prisma.EmployeePayItemInclude;
type ItemRow = Prisma.EmployeePayItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

/** Earning and deduction types, recurring pay items per employee and the workspace's own tax rules (Payroll access). */
@Injectable()
export class PayItemsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Types ----

  /** The workspace's types; the usual ones (one per category, named by their category) are made on first use. */
  async types(): Promise<PayItemType[]> {
    if ((await this.prisma.payItemType.count()) === 0) {
      const workspaceId = currentWorkspaceId();
      await this.prisma.payItemType.createMany({
        data: [
          ...EARNING_CATEGORIES.map((category) => ({ workspaceId, kind: "EARNING", category, taxable: category !== "REIMBURSEMENT", pretax: "NONE" })),
          ...DEDUCTION_CATEGORIES.map((category) => ({ workspaceId, kind: "DEDUCTION", category, taxable: true, pretax: DEFAULT_PRETAX[category] })),
        ],
      });
    }
    const rows = await this.prisma.payItemType.findMany({ orderBy: [{ kind: "desc" }, { createdAt: "asc" }] });
    return rows.map(toPayItemType);
  }

  async createType(input: z.output<typeof payItemTypeInputSchema>): Promise<PayItemType> {
    return toPayItemType(await this.prisma.payItemType.create({ data: { workspaceId: currentWorkspaceId(), ...input } }));
  }

  /** The kind cannot change once created: payslips and recurring items rely on it. */
  async updateType(id: string, input: z.output<typeof payItemTypeInputSchema>): Promise<PayItemType> {
    const row = await this.prisma.payItemType.findUnique({ where: { id } });
    if (!row) throw notFound("Pay item type");
    if (row.kind !== input.kind) throw bad("kind", "The kind of a type cannot change.", "invalid");
    return toPayItemType(await this.prisma.payItemType.update({ where: { id }, data: input }));
  }

  async removeType(id: string): Promise<void> {
    const row = await this.prisma.payItemType.findUnique({ where: { id }, select: { _count: { select: { items: true } } } });
    if (!row) throw notFound("Pay item type");
    if (row._count.items > 0) throw bad("id", "Employees use this type. Turn it off instead.", "inUse");
    await this.prisma.payItemType.delete({ where: { id } });
  }

  // ---- Recurring items ----

  private async toItem(row: ItemRow, soFar?: number): Promise<EmployeePayItem> {
    return {
      id: row.id,
      type: toPayItemType(row.type),
      amount: row.amount === null ? null : decimal(row.amount),
      percent: row.percent === null ? null : decimal(row.percent),
      startDate: row.startDate,
      endDate: row.endDate,
      totalLimit: row.totalLimit === null ? null : decimal(row.totalLimit),
      totalSoFar: soFar ?? (await this.paidSoFar([row.id])).get(row.id) ?? 0,
      note: row.note,
      isActive: row.isActive,
    };
  }

  /** What finalized pay runs paid or took for each recurring item. */
  async paidSoFar(itemIds: string[]): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    if (itemIds.length === 0) return totals;
    const rows = await this.prisma.$queryRaw<{ id: string; total: number }[]>`
      SELECT l->>'recurringId' AS id, COALESCE(SUM((l->>'amount')::numeric), 0)::float AS total
      FROM payslips p
      JOIN pay_runs r ON r.id = p."payRunId"
      CROSS JOIN LATERAL jsonb_array_elements(p.lines) l
      WHERE r.status = 'FINALIZED' AND p."workspaceId" = ${currentWorkspaceId()} AND l->>'recurringId' IN (${Prisma.join(itemIds)})
      GROUP BY 1`;
    for (const r of rows) totals.set(r.id, Math.round(r.total * 100) / 100);
    return totals;
  }

  async items(employeeId: string): Promise<EmployeePayItem[]> {
    const rows = await this.prisma.employeePayItem.findMany({ where: { employeeId }, include: ITEM_INCLUDE, orderBy: { createdAt: "asc" } });
    const soFar = await this.paidSoFar(rows.map((r) => r.id));
    return Promise.all(rows.map((r) => this.toItem(r, soFar.get(r.id) ?? 0)));
  }

  private async checkType(typeId: string) {
    const type = await this.prisma.payItemType.findUnique({ where: { id: typeId } });
    if (!type) throw bad("typeId", "Choose a type.", "invalid");
    return type;
  }

  async createItem(employeeId: string, input: z.output<typeof employeePayItemInputSchema>): Promise<EmployeePayItem> {
    if (!(await this.prisma.employee.count({ where: { id: employeeId } }))) throw notFound("Employee");
    await this.checkType(input.typeId);
    const row = await this.prisma.employeePayItem.create({ data: { workspaceId: currentWorkspaceId(), employeeId, ...input }, include: ITEM_INCLUDE });
    return this.toItem(row, 0);
  }

  async updateItem(id: string, input: z.output<typeof employeePayItemInputSchema>): Promise<EmployeePayItem> {
    if (!(await this.prisma.employeePayItem.count({ where: { id } }))) throw notFound("Pay item");
    await this.checkType(input.typeId);
    return this.toItem(await this.prisma.employeePayItem.update({ where: { id }, data: input, include: ITEM_INCLUDE }));
  }

  /** Past payslips keep their lines; removing only stops future runs from adding it. */
  async removeItem(id: string): Promise<void> {
    if (!(await this.prisma.employeePayItem.count({ where: { id } }))) throw notFound("Pay item");
    await this.prisma.employeePayItem.delete({ where: { id } });
  }

  /** Active items of these employees overlapping the period, with what is left under each limit. */
  async forRun(employeeIds: string[], periodStart: string, periodEnd: string) {
    const rows = await this.prisma.employeePayItem.findMany({
      where: {
        employeeId: { in: employeeIds },
        isActive: true,
        type: { isActive: true },
        OR: [{ startDate: null }, { startDate: { lte: periodEnd } }],
        AND: [{ OR: [{ endDate: null }, { endDate: { gte: periodStart } }] }],
      },
      include: ITEM_INCLUDE,
      orderBy: { createdAt: "asc" },
    });
    const soFar = await this.paidSoFar(rows.filter((r) => r.totalLimit !== null).map((r) => r.id));
    return rows
      .map((r) => ({
        id: r.id,
        employeeId: r.employeeId,
        type: toPayItemType(r.type),
        amount: r.amount === null ? null : decimal(r.amount),
        percent: r.percent === null ? null : decimal(r.percent),
        left: r.totalLimit === null ? null : Math.max(0, decimal(r.totalLimit) - (soFar.get(r.id) ?? 0)),
      }))
      .filter((r) => r.left === null || r.left > 0);
  }

  // ---- Tax rules ----

  private toRule(r: Prisma.TaxRuleGetPayload<object>): TaxRule {
    return {
      id: r.id,
      code: `RULE:${r.id}`,
      builtIn: false,
      name: r.name,
      country: r.country,
      region: r.region,
      kind: r.kind as TaxRule["kind"],
      year: r.year,
      rate: r.rate === null ? null : decimal(r.rate),
      wageCap: r.wageCap === null ? null : decimal(r.wageCap),
      brackets: (r.brackets as { over: number; rate: number }[]) ?? [],
      standardDeduction: decimal(r.standardDeduction),
      allowanceCredit: decimal(r.allowanceCredit),
      years: [],
      replaced: false,
      isActive: r.isActive,
    };
  }

  /** Built-in rules (US federal and California, with the years the CRM has figures for) and the workspace's own. */
  async taxRules(): Promise<TaxRule[]> {
    const own = (await this.prisma.taxRule.findMany({ orderBy: [{ country: "asc" }, { region: "asc" }, { createdAt: "asc" }] })).map((r) => this.toRule(r));
    const fedYears = Object.keys(FEDERAL_TAX).map(Number);
    const caYears = Object.keys(CALIFORNIA_TAX).map(Number);
    const latestFed = FEDERAL_TAX[Math.max(...fedYears)]!;
    const latestCa = CALIFORNIA_TAX[Math.max(...caYears)]!;
    const caReplaced = own.some((r) => r.isActive && r.kind === "INCOME_TAX" && r.country === "US" && r.region === "CA");
    const builtIn = (code: string, region: string | null, kind: TaxRule["kind"], years: number[], v: Partial<TaxRule> = {}): TaxRule => ({
      id: null,
      code,
      builtIn: true,
      name: null,
      country: "US",
      region,
      kind,
      year: null,
      rate: null,
      wageCap: null,
      brackets: [],
      standardDeduction: 0,
      allowanceCredit: 0,
      years,
      replaced: false,
      isActive: true,
      ...v,
    });
    return [
      builtIn("FIT", null, "INCOME_TAX", fedYears),
      builtIn("SS", null, "EMPLOYEE_CONTRIBUTION", fedYears, { rate: FICA.socialSecurity, wageCap: latestFed.socialSecurityWageBase }),
      builtIn("MED", null, "EMPLOYEE_CONTRIBUTION", fedYears, { rate: FICA.medicare }),
      builtIn("MED_ADD", null, "EMPLOYEE_CONTRIBUTION", fedYears, { rate: FICA.additionalMedicare }),
      builtIn("SS_ER", null, "EMPLOYER_CONTRIBUTION", fedYears, { rate: FICA.socialSecurity, wageCap: latestFed.socialSecurityWageBase }),
      builtIn("MED_ER", null, "EMPLOYER_CONTRIBUTION", fedYears, { rate: FICA.medicare }),
      builtIn("FUTA", null, "EMPLOYER_CONTRIBUTION", fedYears, { rate: FICA.futa, wageCap: FICA.futaWageBase }),
      builtIn("CA_PIT", "CA", "INCOME_TAX", caYears, { replaced: caReplaced }),
      builtIn("CA_SDI", "CA", "EMPLOYEE_CONTRIBUTION", caYears, { rate: latestCa.sdiRate }),
      builtIn("CA_ETT", "CA", "EMPLOYER_CONTRIBUTION", caYears, { rate: latestCa.ettRate, wageCap: latestCa.ettWageBase }),
      ...own,
    ];
  }

  /** Active workspace rules, as the tax engine reads them. */
  async activeRules(): Promise<OwnTaxRule[]> {
    const rows = await this.prisma.taxRule.findMany({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
    return rows.map((r) => {
      const rule = this.toRule(r);
      return { id: r.id, name: r.name, country: r.country, region: r.region, kind: rule.kind, year: r.year, rate: rule.rate, wageCap: rule.wageCap, brackets: rule.brackets, standardDeduction: rule.standardDeduction, allowanceCredit: rule.allowanceCredit };
    });
  }

  private data(input: z.output<typeof taxRuleInputSchema>) {
    const income = input.kind === "INCOME_TAX";
    return {
      name: input.name,
      country: input.country,
      region: input.region,
      kind: input.kind,
      year: input.year,
      rate: income ? null : input.rate,
      wageCap: income ? null : input.wageCap,
      brackets: (income ? input.brackets : []) as Prisma.InputJsonValue,
      standardDeduction: income ? input.standardDeduction : 0,
      allowanceCredit: income ? input.allowanceCredit : 0,
      isActive: input.isActive,
    };
  }

  /** One active income tax per place and year: a second would be ignored. */
  private async checkDuplicate(input: z.output<typeof taxRuleInputSchema>, id?: string) {
    if (input.kind !== "INCOME_TAX" || !input.isActive) return;
    const same = await this.prisma.taxRule.count({
      where: { kind: "INCOME_TAX", isActive: true, country: input.country, region: input.region, year: input.year, ...(id ? { id: { not: id } } : {}) },
    });
    if (same) throw bad("region", "This place already has an income tax rule for that year.", "duplicate");
  }

  async createTaxRule(input: z.output<typeof taxRuleInputSchema>): Promise<TaxRule> {
    await this.checkDuplicate(input);
    return this.toRule(await this.prisma.taxRule.create({ data: { workspaceId: currentWorkspaceId(), ...this.data(input) } }));
  }

  async updateTaxRule(id: string, input: z.output<typeof taxRuleInputSchema>): Promise<TaxRule> {
    if (!(await this.prisma.taxRule.count({ where: { id } }))) throw notFound("Tax rule");
    await this.checkDuplicate(input, id);
    return this.toRule(await this.prisma.taxRule.update({ where: { id }, data: this.data(input) }));
  }

  /** Finalized payslips keep their figures. */
  async removeTaxRule(id: string): Promise<void> {
    if (!(await this.prisma.taxRule.count({ where: { id } }))) throw notFound("Tax rule");
    await this.prisma.taxRule.delete({ where: { id } });
  }
}
