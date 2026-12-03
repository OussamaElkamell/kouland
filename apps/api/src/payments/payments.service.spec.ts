import { Prisma } from "@prisma/client";
import type { AuthUser } from "../auth/auth-user";
import type { PrismaService } from "../prisma/prisma.service";
import { PaymentsService } from "./payments.service";

/** My HR's own payments: only the person's own, never cancelled ones, no Payments or HR access needed. */
describe("PaymentsService.mine", () => {
  const user = { id: "user-1" } as AuthUser;

  function service(employee: { id: string } | null, rows: unknown[] = []) {
    const prisma = {
      employee: { findUnique: jest.fn().mockResolvedValue(employee) },
      payment: { findMany: jest.fn().mockResolvedValue(rows) },
    };
    const payments = new PaymentsService(prisma as unknown as PrismaService, {} as never, {} as never, {} as never, {} as never);
    return { payments, prisma };
  }

  it("is empty when the account isn't linked to an employee", async () => {
    const { payments, prisma } = service(null);
    await expect(payments.mine(user)).resolves.toEqual([]);
    expect(prisma.employee.findUnique).toHaveBeenCalledWith({ where: { userId: "user-1" }, select: { id: true } });
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
  });

  it("lists that employee's pending and paid payments", async () => {
    const createdAt = new Date("2026-11-30T15:00:00Z");
    const { payments, prisma } = service({ id: "emp-1" }, [
      { id: "p1", number: 1004, status: "PAID", method: "CASH", amount: new Prisma.Decimal("150.50"), currency: "USD", description: "Bonus", reference: null, paidOn: "2026-11-30", createdAt },
    ]);
    await expect(payments.mine(user)).resolves.toEqual([
      { id: "p1", number: 1004, status: "PAID", method: "CASH", amount: 150.5, currency: "USD", description: "Bonus", reference: null, paidOn: "2026-11-30", createdAt: createdAt.toISOString() },
    ]);
    expect(prisma.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { party: "EMPLOYEE", employeeId: "emp-1", status: { not: "CANCELLED" } } }));
  });
});
