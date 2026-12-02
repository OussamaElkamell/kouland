import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE, API_URL } from "../env";
import { RUN } from "./run";

test.use({ storageState: ADMIN_STATE });
test.describe.configure({ mode: "serial" });

const PLATFORM = `Platform ${RUN}`;
const CUSTOMER = { first: "Dana", last: `Rivers ${RUN}`, email: `dana-${RUN}@example.com` };
let platformId = "";
let customerUrl = "";

/** A date as the CRM's date fields take it (day/month/year), `days` from today. */
function day(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

async function dialog(page: Page) {
  return page.locator("dialog[open]");
}

test("administrator adds a platform without code", async ({ page }) => {
  await page.goto("/admin/settings/platforms");
  await page.getByRole("button", { name: "Add platform" }).click();
  const form = await dialog(page);
  await form.getByLabel("Name").fill(PLATFORM);
  await form.getByRole("button", { name: /Save|Create/ }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("navigation").getByRole("link", { name: PLATFORM })).toBeVisible();
  const platforms = (await (await page.request.get(`${API_URL}/platforms?all=1`)).json()) as Array<{ id: string; name: string }>;
  platformId = platforms.find((p) => p.name === PLATFORM)!.id;
  expect(platformId).toBeTruthy();
});

test("staff create, update and note a customer", async ({ page }) => {
  await page.goto("/admin/customers/new");
  await page.getByLabel("First name").fill(CUSTOMER.first);
  await page.getByLabel("Last name").fill(CUSTOMER.last);
  await page.getByLabel("Email").fill(CUSTOMER.email);
  await page.getByLabel("Phone").fill("+1 918 555 0177");
  await page.getByLabel(PLATFORM).check();
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: `${CUSTOMER.first} ${CUSTOMER.last}` })).toBeVisible();
  customerUrl = page.url();

  await page.getByPlaceholder("Write a note about this customer…").fill("Called about a new website.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Called about a new website.")).toBeVisible();

  await page.getByRole("link", { name: /Edit/ }).first().click();
  await page.getByText("Address", { exact: true }).click();
  await page.getByLabel("City").fill("Tulsa");
  await page.getByRole("button", { name: /Save/ }).click();
  await expect(page.getByText("Tulsa").first()).toBeVisible();
});

test("an opportunity moves through the pipeline to won", async ({ page }) => {
  await page.goto("/admin/sales/new");
  await page.getByLabel("Title").fill(`Website for ${RUN}`);
  await page.getByLabel("Estimated value").fill("4800");
  await page.getByRole("searchbox", { name: "Search a customer by name, email or phone" }).fill(CUSTOMER.last);
  await page.getByRole("option", { name: new RegExp(CUSTOMER.last) }).first().click();
  await page.getByLabel("Platform").selectOption({ label: PLATFORM });
  await page.getByRole("button", { name: "Create opportunity" }).click();
  await expect(page.getByRole("heading", { name: `Website for ${RUN}` })).toBeVisible();
  await page.getByRole("button", { name: "Qualified" }).click();
  await expect(page.getByRole("button", { name: "Qualified" })).toBeDisabled();
  await page.getByRole("button", { name: "Mark as won" }).click();
  const confirm = page.locator("dialog[open]");
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole("button").last().click();
  await expect(page.getByText("Won", { exact: true }).first()).toBeVisible();
});

test("tickets: the website request is triaged and an urgent ticket is opened", async ({ page }) => {
  await page.goto("/admin/tickets");
  await page.getByPlaceholder(/Search/).fill(RUN);
  await page.getByRole("link", { name: new RegExp(`Cannot sign in ${RUN}`) }).click();
  await page.getByLabel("Assigned to").selectOption({ label: "E2E Admin" });
  await page.getByLabel("Status").selectOption({ label: "In progress" });
  await expect(page.getByText("In progress").first()).toBeVisible();

  await page.goto("/admin/tickets/new");
  await page.getByLabel("Subject").fill(`Server down ${RUN}`);
  await page.getByLabel("Description").fill("The customer's website is unreachable since 8 am.");
  await page.getByLabel("Affected service").selectOption({ label: PLATFORM });
  await page.getByLabel("Priority").selectOption({ label: "Urgent" });
  await page.getByRole("button", { name: "Create ticket" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(`Server down ${RUN}`) })).toBeVisible();
});

test("tasks and appointments appear on the dashboard", async ({ page }) => {
  await page.goto("/admin/agenda");
  await page.getByRole("button", { name: "New task" }).click();
  let form = await dialog(page);
  await form.getByLabel("Title").fill(`Send the quote ${RUN}`);
  await form.getByLabel("Due").fill(`${day(-1)} 09:00`);
  await form.getByRole("button", { name: /Save|Create/ }).click();
  await expect(form).toBeHidden();

  await page.getByRole("tab", { name: "Appointments" }).click();
  await page.getByRole("button", { name: "New appointment" }).click();
  form = await dialog(page);
  await form.getByLabel("Title").fill(`Demo with Dana ${RUN}`);
  await form.getByLabel("Starts").fill(`${day(2)} 14:00`);
  await form.getByLabel("Ends").fill(`${day(2)} 15:00`);
  await form.getByRole("button", { name: /Save|Create/ }).click();
  await expect(form).toBeHidden();

  await page.goto("/admin");
  // The panels list the first few items; when servers are reused between runs, earlier runs' items may come first.
  await expect(page.getByText(/Server down e2e/).first()).toBeVisible();
  await expect(page.getByText(/Send the quote e2e/).first()).toBeVisible();
  await expect(page.getByText(/Demo with Dana e2e/).first()).toBeVisible();
});

test("a platform's webhook creates a customer once and adds events to the history", async ({ page }) => {
  await page.goto(`/admin/settings/platforms/${platformId}`);
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
  const integration = (await (await page.request.get(`${API_URL}/platforms/${platformId}/integration`)).json()) as { webhookUrl: string; secret: string };

  const send = async (body: object) => {
    const raw = JSON.stringify(body);
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", integration.secret).update(`${t}.${raw}`).digest("hex");
    return page.request.post(`${API_URL}/webhooks/platforms/${platformId}`, { data: raw, headers: { "Content-Type": "application/json", "X-Kouland-Signature": `t=${t},v1=${v1}` } });
  };
  const email = `erin-${RUN}@example.com`;
  const upsert = { id: `evt-${RUN}-1`, type: "customer.upsert", customer: { externalId: `u-${RUN}`, firstName: "Erin", lastName: `Platform ${RUN}`, email } };
  const first = await send(upsert);
  expect(first.status()).toBe(200);
  expect((await first.json()).status).toBe("PROCESSED");
  expect((await (await send(upsert)).json()).status).toBe("DUPLICATE");
  const event = await send({ id: `evt-${RUN}-2`, type: "event", customer: { externalId: `u-${RUN}` }, event: { name: "booking.created", title: `Booking #812 ${RUN}` } });
  expect((await event.json()).status).toBe("PROCESSED");
  const unsigned = await page.request.post(`${API_URL}/webhooks/platforms/${platformId}`, { data: upsert });
  expect(unsigned.status()).toBe(401);

  await page.goto("/admin/customers");
  await page.getByPlaceholder(/Search/).fill(`Platform ${RUN}`);
  await expect(page.getByRole("link", { name: new RegExp(`Erin Platform ${RUN}`) })).toHaveCount(1);
  // The whole row opens the customer, not only the name: click the stage cell.
  await page.getByRole("row", { name: new RegExp(`Erin Platform ${RUN}`) }).getByRole("cell").nth(1).click();
  await expect(page.getByText(new RegExp(`Booking #812 ${RUN}`))).toBeVisible();
});

test("quick search opens a customer, and the list keeps its search on the way back", async ({ page }) => {
  await page.goto("/admin");
  // The shortcut works once the CRM has loaded (after the session check).
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  await page.keyboard.press("Control+K");
  const search = page.getByRole("combobox", { name: "Quick search" });
  await search.fill(`Erin Platform ${RUN}`);
  await expect(page.getByRole("option", { name: new RegExp(`Erin Platform ${RUN}`) })).toBeVisible();
  await search.press("Enter");
  await expect(page.getByText(new RegExp(`Booking #812 ${RUN}`))).toBeVisible();

  await page.goto("/admin/customers");
  await page.getByPlaceholder(/Search/).fill(`Platform ${RUN}`);
  await expect(page).toHaveURL(/[?&]q=Platform/);
  await page.getByRole("link", { name: new RegExp(`Erin Platform ${RUN}`) }).click();
  await page.getByRole("main").getByRole("link", { name: "Customers" }).click();
  await expect(page.getByPlaceholder(/Search/)).toHaveValue(`Platform ${RUN}`);
});

test("the guided tour can be taken again from the menu", async ({ page }) => {
  await page.goto("/admin");
  await page.getByRole("button", { name: "Take the tour" }).click();
  await page.getByRole("dialog", { name: "Welcome to Kouland CRM" }).getByRole("button", { name: "Show me around" }).click();
  await expect(page.getByRole("dialog", { name: "Find anything fast" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("dialog", { name: "Your menu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Your menu" })).toBeHidden();

  // Paused: the checklist shows the three steps seen, and continues from the next one.
  await page.getByRole("button", { name: /Getting started/ }).click();
  await expect(page.getByText(/3 of \d+ steps done/)).toBeVisible();
  await page.getByRole("button", { name: "Continue the tour" }).click();
  await expect(page.getByRole("dialog", { name: "Customers" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Getting started/ }).click();
  await page.getByRole("button", { name: "Hide guide" }).click();
  await expect(page.getByRole("button", { name: /Getting started/ })).toBeHidden();
});

test("the phone keypad checks a number for its country and suggests customers", async ({ page }) => {
  await page.goto("/admin/phone");
  await page.getByRole("button", { name: "New call" }).click();
  const dialer = await dialog(page);
  await expect(dialer.getByRole("heading", { name: "Call a number" })).toBeVisible();
  await dialer.getByLabel("Country code").selectOption("TN");
  for (const key of "95522160") await dialer.getByRole("button", { name: key, exact: true }).click();
  await expect(dialer.getByLabel("Number", { exact: true })).toHaveValue("95 522 160");
  await expect(dialer.getByText(/Ready: \+216 95 522 160 \(Tunisia\)/)).toBeVisible();

  // A number typed with + picks its country; a name finds the customer, whose number fills in.
  await dialer.getByLabel("Number", { exact: true }).fill("+44 20 7123 4567");
  await expect(dialer.getByLabel("Country code")).toHaveValue("GB");
  await dialer.getByLabel("Number", { exact: true }).fill(CUSTOMER.last);
  await dialer.getByRole("button", { name: new RegExp(`Dana Rivers ${RUN}`) }).click();
  await expect(dialer.getByText(new RegExp(`Linked to Dana Rivers ${RUN}`))).toBeVisible();
});

test("the website application reaches Recruitment", async ({ page }) => {
  await page.goto("/admin/recruitment");
  await page.getByPlaceholder(/Search/).fill(RUN);
  // The whole card opens the application, not only the name: click its padding.
  await page.getByRole("listitem").filter({ has: page.getByRole("link", { name: `Cleo ${RUN}` }) }).click({ position: { x: 6, y: 6 } });
  await expect(page.getByText("Support engineer").first()).toBeVisible();
  await page.getByLabel("Status").selectOption({ label: "Interview" });
  await expect(page.getByText("Moved to Interview")).toBeVisible();
});

test("the website's ticket notified the administrator", async ({ page }) => {
  await page.goto("/admin");
  await page.getByRole("button", { name: /Notifications/ }).first().click();
  await expect(page.getByText(new RegExp(`New ticket #[0-9]+: Cannot sign in ${RUN}`))).toBeVisible();
});

test("a company customer with a contact person", async ({ page }) => {
  await page.goto("/admin/customers/new");
  await page.getByRole("radio", { name: "Company" }).click();
  await page.getByLabel("Company name").fill(`Acme ${RUN}`);
  await page.getByLabel(PLATFORM).check();
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { name: `Acme ${RUN}` })).toBeVisible();
  await page.getByRole("button", { name: "Add contact" }).click();
  const form = page.locator("dialog[open]");
  await form.getByLabel("First name").fill("Hugo");
  await form.getByLabel("Last name").fill("Contact");
  await form.getByLabel("Email").fill(`hugo-${RUN}@example.com`);
  await form.getByRole("button", { name: /Save|Add/ }).last().click();
  await expect(page.getByText("Hugo Contact").first()).toBeVisible();
});

test("the CRM switches language", async ({ page }) => {
  await page.goto("/admin");
  await page.locator("#crm-language").selectOption("fr");
  await expect(page.getByRole("navigation").first().getByRole("link", { name: "Clients" })).toBeVisible();
  await page.locator("#crm-language").selectOption("en");
  await expect(page.getByRole("navigation").first().getByRole("link", { name: "Customers" })).toBeVisible();
});

test("HR: an employee record and a type of time off", async ({ page }) => {
  await page.goto("/admin/hr/employees/new");
  await page.getByLabel("First name").fill("Jade");
  await page.getByLabel("Last name").fill(`Employee ${RUN}`);
  await page.getByLabel("Job title").fill("Support specialist");
  await page.getByLabel("Start date").fill(day(-30));
  await page.getByLabel("Annual salary").fill("60000");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(`Jade Employee ${RUN}`) })).toBeVisible();
  await expect(page.getByText("$60,000.00")).toBeVisible();

  await page.goto("/admin/hr/time-off");
  await page.getByRole("button", { name: "Add type" }).click();
  const form = page.locator("dialog[open]");
  await form.getByLabel("Name").fill(`PTO ${RUN}`);
  await form.getByLabel("Days a year").fill("15");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`PTO ${RUN}`)).toBeVisible();
});
