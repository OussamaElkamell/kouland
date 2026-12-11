import { Test } from "@nestjs/testing";
import { AppModule } from "./app.module";
import { PrismaService } from "./prisma/prisma.service";

/**
 * Builds the whole application (no database): catches what unit tests cannot, such as a provider Nest cannot
 * create because of an import loop between services.
 */
describe("AppModule", () => {
  it("creates every module and provider", async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    expect(moduleRef.get(PrismaService)).toBeDefined();
    await moduleRef.close();
  }, 30_000);
});
