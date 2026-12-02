import { expect, test as setup } from "@playwright/test";
import { ADMIN, ADMIN_STATE } from "../env";


/** Signs the administrator in once; the other tests reuse the session. */
setup("administrator signs in", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome, E2E/ })).toBeVisible();
  // The guided tour starts by itself on a first visit; dismissed here, and remembered in the saved session.
  await page.getByRole("dialog", { name: "Welcome to Kouland CRM" }).getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("dialog", { name: "Welcome to Kouland CRM" })).toBeHidden();
  // Skipped, not finished: "Getting started" stays at the bottom right with the steps done. Hidden for the other tests.
  await page.getByRole("button", { name: /Getting started/ }).click();
  await expect(page.getByText(/1 of \d+ steps done/)).toBeVisible();
  await page.getByRole("button", { name: "Hide guide" }).click();
  await expect(page.getByRole("button", { name: /Getting started/ })).toBeHidden();
  await page.context().storageState({ path: ADMIN_STATE });
});
