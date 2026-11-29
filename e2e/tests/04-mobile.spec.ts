import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE } from "../env";

/** Collects JavaScript errors the page throws or logs, so a page that "looks fine" but is broken still fails. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource|favicon/.test(message.text())) errors.push(message.text());
  });
  return errors;
}

/** Phone size (Pixel 7): nothing wider than the screen, and the menus open. */
async function noSideways(page: Page, path: string) {
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, screen: window.innerWidth }));
  expect(widths.page, `${path} scrolls sideways`).toBeLessThanOrEqual(widths.screen + 1);
}

test.describe("website on a phone", () => {
  test("pages fit the screen and the menu opens", async ({ page }) => {
    const errors = watchErrors(page);
    for (const path of ["/en", "/en/platforms", "/en/services", "/en/about", "/en/careers", "/en/careers/apply", "/en/contact", "/en/support"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await noSideways(page, path);
    }
    await page.goto("/en");
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("link", { name: "Platforms" }).first()).toBeVisible();
    await page.getByRole("link", { name: "Careers" }).first().click();
    await expect(page).toHaveURL(/\/en\/careers/);
    expect(errors, "browser errors").toEqual([]);
  });
});

test.describe("CRM on a phone", () => {
  test.use({ storageState: ADMIN_STATE });

  test("screens fit the screen and the menu opens as a drawer", async ({ page }) => {
    const errors = watchErrors(page);
    for (const path of ["/admin", "/admin/customers", "/admin/sales", "/admin/tickets", "/admin/agenda", "/admin/recruitment", "/admin/hr", "/admin/settings/users", "/admin/settings/platforms"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await noSideways(page, path);
    }
    await page.goto("/admin");
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.getByRole("dialog", { name: "CRM menu" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", { name: "Customers" }).click();
    await expect(page).toHaveURL(/\/admin\/customers/);
    await expect(drawer).toBeHidden();
    expect(errors, "browser errors").toEqual([]);
  });
});
