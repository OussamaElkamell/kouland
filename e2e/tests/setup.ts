import { expect, test as setup } from "@playwright/test";
import { ADMIN, ADMIN_STATE } from "../env";


/** Signs the administrator in once; the other tests reuse the session. */
setup("administrator signs in", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome, E2E/ })).toBeVisible();
  await page.context().storageState({ path: ADMIN_STATE });
});
