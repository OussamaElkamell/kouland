// A pretend Kouland platform ("KoulandHost demo") with its own small database, wired to the Kouland CRM the way a
// real platform is: every sign-up, profile change and booking is sent to the platform's CRM webhook, signed with
// its secret. No dependencies: Node.js 18+.
//
//   KOULAND_WEBHOOK_SECRET=whsec_... node server.mjs      (or put the values in a .env file next to this one)
//   open http://localhost:4200

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- Settings (.env next to this file, then the environment) ----
const envFile = path.join(here, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
  }
}
const PORT = Number(process.env.PORT) || 4200;
const WEBHOOK_URL = process.env.KOULAND_WEBHOOK_URL || "https://koulandweb-staging.up.railway.app/backend/api/webhooks/platforms/cmwwnh7ue0009p313n1froukh";
const WEBHOOK_SECRET = process.env.KOULAND_WEBHOOK_SECRET || "";

// ---- The fake database: a JSON file ----
const DB_FILE = path.join(here, "db.json");
const SEED = {
  guests: [
    { id: "guest_1", firstName: "Maria", lastName: "Lopez", email: "maria.lopez@example.com", phone: "+19185550101", city: "Tulsa", country: "United States", createdAt: new Date().toISOString() },
    { id: "guest_2", firstName: "James", lastName: "Carter", email: "james.carter@example.com", phone: "+19185550102", city: "Oklahoma City", country: "United States", createdAt: new Date().toISOString() },
  ],
  bookings: [],
  webhookLog: [],
};
const load = () => (fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, "utf8")) : structuredClone(SEED));
const save = (db) => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
let db = load();
save(db);
const newId = (prefix) => `${prefix}_${crypto.randomBytes(4).toString("hex")}`;

// ---- Sending to the CRM: exactly what a real platform does ----
const asCustomer = (guest) => ({
  externalId: guest.id,
  type: "INDIVIDUAL",
  firstName: guest.firstName,
  lastName: guest.lastName,
  email: guest.email || null,
  phone: guest.phone || null,
  city: guest.city || null,
  country: guest.country || null,
});

async function sendToCrm(event) {
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac("sha256", WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest("hex");
  const entry = { at: new Date().toISOString(), id: event.id, type: event.type, title: event.event?.title ?? null, request: event, status: 0, response: "" };
  try {
    const response = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kouland-Signature": `t=${timestamp},v1=${signature}` },
      body,
    });
    entry.status = response.status;
    entry.response = await response.text();
  } catch (error) {
    entry.response = `Could not reach the CRM: ${error.message}`;
  }
  db.webhookLog.unshift(entry);
  db.webhookLog = db.webhookLog.slice(0, 50);
  save(db);
  return entry;
}

const upsertEvent = (guest, reason) => ({ id: `${reason}-${guest.id}-${Date.now()}`, type: "customer.upsert", customer: asCustomer(guest) });
const historyEvent = (guest, name, title, details, ref) => ({
  id: `${name}-${ref}`,
  type: "event",
  customer: { externalId: guest.id, email: guest.email || undefined },
  event: { name, title, details, url: `http://localhost:${PORT}/#${ref}`, occurredAt: new Date().toISOString() },
});

// ---- Pages ----
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ROOMS = ["Garden room", "Sea view suite", "Family room", "Loft"];

function page(flash) {
  const guestName = (id) => {
    const g = db.guests.find((x) => x.id === id);
    return g ? `${g.firstName} ${g.lastName}` : id;
  };
  const statusTone = (s) => (s >= 200 && s < 300 ? "ok" : "bad");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KoulandHost demo</title>
<style>
  :root { color-scheme: light dark; --b: #8882; --brand: #e11d48; }
  * { box-sizing: border-box; }
  body { font: 15px/1.5 system-ui, sans-serif; margin: 0; padding: 24px; max-width: 1100px; margin-inline: auto; }
  h1 { margin: 0 0 4px; } h2 { margin: 0 0 12px; font-size: 18px; }
  .muted { opacity: .7; font-size: 13px; }
  .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); margin-top: 16px; }
  section { border: 1px solid var(--b); border-radius: 12px; padding: 16px; }
  form { display: grid; gap: 8px; } .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  input, select, button { font: inherit; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--b); }
  button { background: var(--brand); color: #fff; border: 0; cursor: pointer; font-weight: 600; }
  button.ghost { background: transparent; color: inherit; border: 1px solid var(--b); }
  table { width: 100%; border-collapse: collapse; font-size: 14px; } td, th { text-align: left; padding: 6px 4px; border-bottom: 1px solid var(--b); vertical-align: top; }
  .flash { padding: 10px 14px; border-radius: 10px; background: #16a34a22; margin-top: 12px; }
  .ok { color: #16a34a; font-weight: 600; } .bad { color: #dc2626; font-weight: 600; }
  code { font-size: 12px; word-break: break-all; } details summary { cursor: pointer; }
  .inline { display: inline; }
</style></head><body>
<h1>KoulandHost <span class="muted">demo platform</span></h1>
<p class="muted">A fake platform with its own database (db.json). Each sign-up, profile change and booking is sent to the CRM at <code>${esc(WEBHOOK_URL)}</code>${WEBHOOK_SECRET ? "" : ' — <span class="bad">no KOULAND_WEBHOOK_SECRET set: the CRM will refuse the calls (401)</span>'}.</p>
${flash ? `<div class="flash">${esc(flash)}</div>` : ""}
<div class="grid">
  <section>
    <h2>Sign up a guest</h2>
    <form method="post" action="/signup">
      <div class="row"><input name="firstName" placeholder="First name" required><input name="lastName" placeholder="Last name" required></div>
      <input name="email" type="email" placeholder="Email">
      <input name="phone" placeholder="Phone (+19185550123)">
      <div class="row"><input name="city" placeholder="City"><input name="country" placeholder="Country" value="United States"></div>
      <button>Sign up → sends customer.upsert</button>
    </form>
  </section>
  <section>
    <h2>Book a room</h2>
    <form method="post" action="/book">
      <select name="guestId">${db.guests.map((g) => `<option value="${esc(g.id)}">${esc(g.firstName)} ${esc(g.lastName)}</option>`).join("")}</select>
      <div class="row"><select name="room">${ROOMS.map((r) => `<option>${r}</option>`).join("")}</select><input name="nights" type="number" min="1" max="30" value="2"></div>
      <input name="checkIn" type="date" value="${new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)}">
      <button>Book → sends event booking.created</button>
    </form>
    <form method="post" action="/ping" style="margin-top:8px"><button class="ghost">Test the connection (ping)</button></form>
  </section>
</div>

<section style="margin-top:16px">
  <h2>Guests <span class="muted">(${db.guests.length})</span></h2>
  <table><tr><th>Guest</th><th>Contact</th><th>City</th><th>Change the phone</th></tr>
  ${db.guests
    .map(
      (g) => `<tr><td><strong>${esc(g.firstName)} ${esc(g.lastName)}</strong><br><span class="muted">${esc(g.id)}</span></td><td>${esc(g.email)}<br>${esc(g.phone)}</td><td>${esc(g.city)}</td>
      <td><form method="post" action="/update" class="row"><input type="hidden" name="guestId" value="${esc(g.id)}"><input name="phone" value="${esc(g.phone)}"><button class="ghost">Save → upsert</button></form></td></tr>`,
    )
    .join("")}
  </table>
  <form method="post" action="/sync-all" style="margin-top:8px"><button class="ghost">Send every guest to the CRM (first sync)</button></form>
</section>

<section style="margin-top:16px">
  <h2>Bookings <span class="muted">(${db.bookings.length})</span></h2>
  ${
    db.bookings.length
      ? `<table><tr><th>Booking</th><th>Guest</th><th>Stay</th><th>Status</th><th></th></tr>${db.bookings
          .map(
            (b) => `<tr id="${esc(b.id)}"><td>${esc(b.number)}</td><td>${esc(guestName(b.guestId))}</td><td>${esc(b.room)}, ${b.nights} night(s) from ${esc(b.checkIn)}</td><td>${esc(b.status)}</td>
            <td>${b.status === "confirmed" ? `<form method="post" action="/cancel" class="inline"><input type="hidden" name="bookingId" value="${esc(b.id)}"><button class="ghost">Cancel → event</button></form>` : ""}</td></tr>`,
          )
          .join("")}</table>`
      : '<p class="muted">No bookings yet.</p>'
  }
</section>

<section style="margin-top:16px">
  <h2>Sent to the CRM <span class="muted">(latest first)</span></h2>
  ${
    db.webhookLog.length
      ? `<table><tr><th>When</th><th>Type</th><th>Event id</th><th>CRM answer</th></tr>${db.webhookLog
          .map(
            (e) => `<tr><td>${esc(new Date(e.at).toLocaleTimeString())}</td><td>${esc(e.type)}${e.title ? `<br><span class="muted">${esc(e.title)}</span>` : ""}</td><td><code>${esc(e.id)}</code></td>
            <td><span class="${statusTone(e.status)}">${e.status || "error"}</span> <code>${esc(e.response)}</code>
            <details><summary class="muted">what was sent</summary><pre><code>${esc(JSON.stringify(e.request, null, 2))}</code></pre></details></td></tr>`,
          )
          .join("")}</table>`
      : '<p class="muted">Nothing sent yet.</p>'
  }
</section>
</body></html>`;
}

// ---- Actions ----
const readForm = (req) =>
  new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(raw))));
  });

const summary = (entry) => `CRM answered ${entry.status || "nothing"}: ${entry.response}`;

const actions = {
  async "/signup"(form) {
    const guest = { id: newId("guest"), firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(), phone: form.phone.trim(), city: form.city.trim(), country: form.country.trim(), createdAt: new Date().toISOString() };
    db.guests.push(guest);
    save(db);
    return `${guest.firstName} signed up. ${summary(await sendToCrm(upsertEvent(guest, "signup")))}`;
  },
  async "/update"(form) {
    const guest = db.guests.find((g) => g.id === form.guestId);
    if (!guest) return "No such guest.";
    guest.phone = form.phone.trim();
    save(db);
    return `Phone saved. ${summary(await sendToCrm(upsertEvent(guest, "profile")))}`;
  },
  async "/book"(form) {
    const guest = db.guests.find((g) => g.id === form.guestId);
    if (!guest) return "No such guest.";
    const booking = { id: newId("booking"), number: `#H${1000 + db.bookings.length + 1}`, guestId: guest.id, room: form.room, nights: Number(form.nights) || 1, checkIn: form.checkIn, status: "confirmed" };
    db.bookings.unshift(booking);
    save(db);
    const event = historyEvent(guest, "booking.created", `Booking ${booking.number} confirmed`, `${booking.room}, ${booking.nights} night(s) from ${booking.checkIn}`, booking.id);
    return `Booking ${booking.number} made. ${summary(await sendToCrm(event))}`;
  },
  async "/cancel"(form) {
    const booking = db.bookings.find((b) => b.id === form.bookingId);
    const guest = booking && db.guests.find((g) => g.id === booking.guestId);
    if (!booking || !guest) return "No such booking.";
    booking.status = "cancelled";
    save(db);
    const event = historyEvent(guest, "booking.cancelled", `Booking ${booking.number} cancelled`, `${booking.room}, ${booking.nights} night(s) from ${booking.checkIn}`, `${booking.id}-cancelled`);
    return `Booking ${booking.number} cancelled. ${summary(await sendToCrm(event))}`;
  },
  async "/sync-all"() {
    const results = [];
    for (const guest of db.guests) results.push(await sendToCrm(upsertEvent(guest, "sync")));
    return `Sent ${results.length} guests: ${results.map((r) => r.status).join(", ")}.`;
  },
  async "/ping"() {
    return summary(await sendToCrm({ id: `ping-${Date.now()}`, type: "ping" }));
  },
};

let flash = "";
http
  .createServer(async (req, res) => {
    try {
      if (req.method === "POST" && actions[req.url]) {
        flash = await actions[req.url](await readForm(req));
        res.writeHead(303, { Location: "/" }).end();
        return;
      }
      if (req.method === "GET" && req.url === "/") {
        const body = page(flash);
        flash = "";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
        return;
      }
      res.writeHead(404).end("Not found");
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain" }).end(String(error?.stack ?? error));
    }
  })
  .listen(PORT, () => console.log(`KoulandHost demo on http://localhost:${PORT} → ${WEBHOOK_URL}${WEBHOOK_SECRET ? "" : " (no secret set!)"}`));
