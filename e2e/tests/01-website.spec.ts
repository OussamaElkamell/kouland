import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { API_URL, repoRoot } from "../env";
import { RUN } from "./run";

test.describe("public website", () => {
  test("home page in the three languages", async ({ page }) => {
    const headlines = { en: "One company.", fr: "Une seule entreprise.", es: "Una sola empresa." };
    for (const [locale, headline] of Object.entries(headlines)) {
      await page.goto(`/${locale}`);
      await expect(page.locator("h1")).toContainText(headline);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
    }
  });

  test("main pages open", async ({ page }) => {
    for (const path of ["/en/platforms", "/en/services", "/en/about", "/en/careers", "/en/contact", "/en/support", "/en/privacy", "/en/terms-of-service"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expect(page.locator("h1"), path).toBeVisible();
    }
  });

  test("security headers on pages and API", async ({ page }) => {
    const response = await page.goto("/en");
    const headers = response!.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-powered-by"]).toBeUndefined();
    const api = await page.request.get(`${API_URL}/health`);
    expect(api.headers()["x-powered-by"]).toBeUndefined();
    expect(api.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("unknown address shows the not-found page", async ({ page }) => {
    const response = await page.goto("/en/this-page-does-not-exist");
    expect(response?.status()).toBe(404);
  });

  test("contact form sends a message", async ({ page }) => {
    await page.goto("/en/contact");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Enter your name (at least 2 characters).")).toBeVisible();
    await page.getByLabel("Your name").fill(`Ada ${RUN}`);
    await page.getByLabel("Email").fill(`ada-${RUN}@example.com`);
    await page.getByLabel("How can we help?").fill("We would like a website and hosting for our shop.");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Thank you. We have your message.")).toBeVisible();
  });

  test("support form opens a ticket", async ({ page }) => {
    await page.goto("/en/support");
    await page.getByLabel("Your name").fill(`Bea ${RUN}`);
    await page.getByLabel("Email", { exact: true }).fill(`bea-${RUN}@example.com`);
    await page.getByLabel("Subject").fill(`Cannot sign in ${RUN}`);
    await page.getByLabel("What is happening?").fill("Since this morning the sign-in page shows an error.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Thank you. We have your request.")).toBeVisible();
    await expect(page.getByText(/Ticket #\d+/)).toBeVisible();
  });

  test("careers application with a CV", async ({ page }) => {
    await page.goto("/en/careers/apply");
    await page.getByLabel("Full name").fill(`Cleo ${RUN}`);
    await page.getByLabel("Email").fill(`cleo-${RUN}@example.com`);
    await page.getByLabel("Phone").fill("+1 918 555 0142");
    await page.getByLabel("City").fill("Tulsa");
    await page.getByLabel("Country").fill("United States");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "The role" })).toBeVisible();

    const pickFirstChoices = async () => {
      // Each choice list is a group of radio buttons: take the first option where nothing is chosen yet.
      for (const group of await page.getByRole("group").filter({ has: page.getByRole("radio") }).all()) {
        if (!(await group.getByRole("radio", { checked: true }).count())) await group.getByRole("radio").first().click();
      }
    };
    await pickFirstChoices();
    await page.getByLabel("Position you are applying for").fill("Support engineer");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Your experience" })).toBeVisible();

    await pickFirstChoices();
    await page.getByLabel("Main skills").fill("Networking, customer support");
    await page.getByLabel("Why do you want to join Kouland?").fill("I enjoy solving technical problems for customers every day.");
    await page.locator('input[type="file"]').setInputFiles(resolve(repoRoot, "e2e/fixtures/cv.pdf"));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Availability" })).toBeVisible();

    await page.getByLabel("Available from").fill("15/01/2027");
    await page.getByLabel(/I agree that Kouland Technology may store/).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Review and send" })).toBeVisible();

    await expect(page.getByText(`Cleo ${RUN}`)).toBeVisible();
    await page.getByRole("button", { name: "Send my application" }).click();
    await expect(page.getByText("Thank you. We have your application.")).toBeVisible();
  });
});
