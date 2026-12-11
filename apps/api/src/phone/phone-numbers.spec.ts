import type { PrismaService } from "../prisma/prisma.service";
import { PhoneNumbersService, normalizeNumber } from "./phone-numbers.service";
import { phoneProvider } from "./provider";

/** A workspace with a default main line, a number for KoulandHost alone, and one shared by Host and Bot. */
function service() {
  const numbers = [
    { number: "+13125550100", isDefault: true, platforms: [] as string[] },
    { number: "+13125550111", isDefault: false, platforms: ["host", "bot"] },
    { number: "+13125550122", isDefault: false, platforms: ["host"] },
  ];
  const prisma = {
    phoneNumber: {
      findMany: async ({ where }: { where: { platforms: { some: { platformId: string } } } }) =>
        numbers.filter((n) => n.platforms.includes(where.platforms.some.platformId)).map((n) => ({ number: n.number, _count: { platforms: n.platforms.length } })),
      findFirst: async () => numbers.find((n) => n.isDefault) ?? null,
    },
    customerPlatform: {
      findMany: async ({ where }: { where: { customerId: string } }) => (where.customerId === "c_host" ? [{ platformId: "host" }] : [{ platformId: "host" }, { platformId: "bot" }]),
    },
  } as unknown as PrismaService;
  return new PhoneNumbersService(prisma);
}

describe("PhoneNumbersService", () => {
  it("shows the number of the platform alone before a shared one", async () => {
    expect(await service().outgoing("host", "+19999999999")).toEqual({ number: "+13125550122", platformId: "host" });
    expect(await service().outgoing("bot", "+19999999999")).toEqual({ number: "+13125550111", platformId: "bot" });
  });

  it("falls back to the default number, then to the server's number", async () => {
    expect(await service().outgoing("event", "+19999999999")).toEqual({ number: "+13125550100", platformId: "event" });
    expect(await service().outgoing(null, "+19999999999")).toEqual({ number: "+13125550100", platformId: null });
  });

  it("takes the customer's platform only when they have exactly one", async () => {
    expect(await service().platformFor("c_host", undefined)).toBe("host");
    expect(await service().platformFor("c_both", undefined)).toBeNull();
    expect(await service().platformFor(null, undefined)).toBeNull();
  });

  it("compares numbers without spaces or punctuation", () => {
    expect(normalizeNumber("+1 (312) 555-0100")).toBe("+13125550100");
  });

  it("uses Twilio unless PHONE_PROVIDER is freepbx", () => {
    const before = process.env.PHONE_PROVIDER;
    delete process.env.PHONE_PROVIDER;
    expect(phoneProvider()).toBe("twilio");
    process.env.PHONE_PROVIDER = "FreePBX";
    expect(phoneProvider()).toBe("freepbx");
    if (before === undefined) delete process.env.PHONE_PROVIDER;
    else process.env.PHONE_PROVIDER = before;
  });
});
