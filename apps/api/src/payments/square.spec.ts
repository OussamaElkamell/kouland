import { createHmac } from "node:crypto";
import { createPaymentSchema } from "@kouland/contracts";
import { squareSignature, toMinorUnits, validSquareRequest } from "./square";

describe("Square helpers", () => {
  it("converts amounts to Square's smallest unit", () => {
    expect(toMinorUnits(12.5, "USD")).toBe(1250);
    expect(toMinorUnits(19.99, "usd")).toBe(1999);
    expect(toMinorUnits(0.1 + 0.2, "EUR")).toBe(30);
    expect(toMinorUnits(1500, "JPY")).toBe(1500);
  });

  it("checks webhook signatures over the notification URL and the exact body", () => {
    const url = "https://api.kouland.com/api/webhooks/square";
    const body = Buffer.from('{"type":"payment.updated"}');
    const expected = createHmac("sha256", "key").update(url + body.toString()).digest("base64");
    expect(squareSignature("key", url, body)).toBe(expected);
    expect(validSquareRequest("key", url, body, expected)).toBe(true);
    expect(validSquareRequest("key", url, Buffer.from('{"type":"payment.created"}'), expected)).toBe(false);
    expect(validSquareRequest("other", url, body, expected)).toBe(false);
    expect(validSquareRequest("key", url, body, undefined)).toBe(false);
  });
});

describe("createPaymentSchema", () => {
  const base = { party: "CUSTOMER", customerId: "c1", amount: "120.50", description: "Website setup" } as const;

  it("accepts a Square link for a customer", () => {
    const parsed = createPaymentSchema.parse({ ...base, provider: "SQUARE" });
    expect(parsed).toMatchObject({ amount: 120.5, currency: "USD", provider: "SQUARE", paid: false });
  });

  it("needs how and when for a payment already received", () => {
    const result = createPaymentSchema.safeParse({ ...base, paid: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(expect.arrayContaining(["method", "paidOn"]));
    expect(createPaymentSchema.safeParse({ ...base, paid: true, method: "CASH", paidOn: "2026-12-02" }).success).toBe(true);
  });

  it("refuses zero, a Square link for an employee, and a missing customer", () => {
    expect(createPaymentSchema.safeParse({ ...base, amount: 0 }).success).toBe(false);
    expect(createPaymentSchema.safeParse({ party: "EMPLOYEE", employeeId: "e1", amount: 50, description: "Bonus", provider: "SQUARE" }).success).toBe(false);
    expect(createPaymentSchema.safeParse({ party: "CUSTOMER", amount: 50, description: "x" }).success).toBe(false);
    expect(createPaymentSchema.safeParse({ party: "EMPLOYEE", employeeId: "e1", amount: 50, description: "Bonus", paid: true, method: "SQUARE", paidOn: "2026-12-02" }).success).toBe(true);
  });
});
