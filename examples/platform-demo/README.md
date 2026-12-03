# KoulandHost demo platform

A pretend Kouland platform with its own small database (`db.json`), connected to the Kouland CRM the way a real
platform is. Use it to see what the CRM receives before a real platform's developers write their side.

What it sends to the CRM, signed with the platform's secret:

| On the demo site | Sent to the CRM |
|---|---|
| Sign up a guest | `customer.upsert` (the guest becomes a CRM customer) |
| Change a guest's phone | `customer.upsert` (the CRM fills in only what it does not have yet) |
| Book a room | `event` `booking.created` (a line in the customer's history) |
| Cancel a booking | `event` `booking.cancelled` |
| Send every guest | one `customer.upsert` per guest (a first sync) |
| Test the connection | `ping` |

The "Sent to the CRM" table shows each call, what was sent and the CRM's answer.

## Run it

1. In the CRM: **Settings → Platforms → KoulandHost → Integration**, turn it on, copy the webhook address and the
   signing secret.
2. Next to this file, create `.env` (never commit it):

   ```
   KOULAND_WEBHOOK_URL=https://…/backend/api/webhooks/platforms/<platform id>
   KOULAND_WEBHOOK_SECRET=whsec_…
   ```

3. `node server.mjs` (Node.js 18 or later, no install), then open http://localhost:4200.

Delete `db.json` to start again with the two sample guests.
