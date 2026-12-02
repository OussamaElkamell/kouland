import { expect, test } from "@playwright/test";
import { ADMIN_STATE, API_URL } from "../env";
import { RUN } from "./run";

test.use({ storageState: ADMIN_STATE });

/**
 * An employee who may only view customers of one platform: the administrator invites them, they choose their
 * password from the invitation link, and they only see and do what they were given (screens and API).
 */
test("a limited employee only sees and does what they were given", async ({ page, browser }) => {
  // A platform of their own, with one customer; the customers of other platforms must stay hidden.
  const platform = await (await page.request.post(`${API_URL}/platforms`, { data: { name: `Scoped ${RUN}` } })).json();
  await page.request.post(`${API_URL}/customers`, { data: { customer: { type: "INDIVIDUAL", firstName: "Finn", lastName: `Scoped ${RUN}` }, platformIds: [platform.id] } });
  const hidden = await page.request.post(`${API_URL}/customers`, { data: { customer: { type: "INDIVIDUAL", firstName: "Gale", lastName: `Hidden ${RUN}` }, platformIds: [] } });
  const hiddenId = (await hidden.json()).id as string;

  // The administrator invites the employee.
  await page.goto("/admin/settings/users");
  await page.getByRole("button", { name: "Add account" }).click();
  const form = page.locator("dialog[open]");
  await form.getByLabel("Name").fill(`Ivy ${RUN}`);
  await form.getByLabel("Email", { exact: true }).fill(`ivy-${RUN}@example.com`);
  await form.getByLabel("Role").selectOption({ label: "Employee" });
  await form.locator("#access-CUSTOMERS").selectOption({ label: "View" });
  for (const area of ["SALES", "TICKETS", "TASKS", "EMAILS", "PHONE"]) await form.locator(`#access-${area}`).selectOption({ label: "No access" });
  await form.getByLabel(`Scoped ${RUN}`).check();
  await form.getByRole("button", { name: "Send invitation" }).click();
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();
  expect(link).toContain("/admin/link?token=");

  // The employee chooses a password from the link and is signed in.
  const employee = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const me = await employee.newPage();
  await me.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await me.getByLabel("Password", { exact: true }).fill("Ivy-password-2026");
  await me.getByLabel("Repeat the password").fill("Ivy-password-2026");
  await me.getByRole("button", { name: "Save and sign in" }).click();
  await expect(me.getByRole("heading", { name: /Welcome, Ivy/ })).toBeVisible();
  await me.getByRole("dialog", { name: "Welcome to Kouland CRM" }).getByRole("button", { name: "Not now" }).click();

  // Menu: customers only.
  const menu = me.getByRole("navigation").first();
  await expect(menu.getByRole("link", { name: "Customers" })).toBeVisible();
  for (const item of ["Sales", "Tickets", "Tasks & appointments", "Recruitment", "HR", "Emails", "Phone", "Accounts", "Platform settings"]) {
    await expect(menu.getByRole("link", { name: item, exact: true }), item).toHaveCount(0);
  }

  // Customers: their platform's only, read-only.
  await me.goto("/admin/customers");
  await me.getByPlaceholder(/Search/).fill(RUN);
  await expect(me.getByRole("link", { name: new RegExp(`Finn Scoped ${RUN}`) })).toBeVisible();
  await expect(me.getByRole("link", { name: new RegExp(`Dana Rivers ${RUN}`) })).toHaveCount(0);
  await expect(me.getByRole("link", { name: "Add customer" })).toHaveCount(0);

  // An administrator-only page answers with a notice, not the page.
  await me.goto("/admin/settings/users");
  await expect(me.getByText("Only administrators can manage accounts.")).toBeVisible();

  // The API refuses the rest, whatever the screen shows.
  const api = me.request;
  expect((await api.post(`${API_URL}/customers`, { data: { customer: { type: "INDIVIDUAL", firstName: "X" }, platformIds: [platform.id] } })).status()).toBe(403);
  expect((await api.get(`${API_URL}/customers/${hiddenId}`)).status()).toBe(404);
  for (const path of ["/opportunities", "/tickets", "/users", "/recruitment/applications", "/hr/employees", "/email/inboxes", "/calls", "/sms"]) {
    expect((await api.get(`${API_URL}${path}`)).status(), path).toBe(403);
  }
  await employee.close();
});

test("signing in with a wrong password is refused", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill("admin@e2e.kouland.test");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get(`${API_URL}/auth/me`)).status()).toBe(401);
  await context.close();
});
