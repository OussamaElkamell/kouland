import { BadGatewayException, ServiceUnavailableException } from "@nestjs/common";
import { createHmac } from "node:crypto";
import { safeEqual } from "../common/secrets";

/**
 * Square over its REST API, with fetch.
 *   Payment links: https://developer.squareup.com/reference/square/checkout-api/create-payment-link
 *   Orders:        https://developer.squareup.com/reference/square/orders-api/retrieve-order
 *   Webhooks:      https://developer.squareup.com/docs/webhooks/step3validate
 * Set SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID (the location that receives the money), SQUARE_ENVIRONMENT
 * ("sandbox" for Square's test environment, else production), and SQUARE_WEBHOOK_SIGNATURE_KEY (from the webhook
 * subscription) so paid links are marked paid on their own.
 */
export interface SquareConfig {
  accessToken: string;
  locationId: string;
  sandbox: boolean;
}

export function squareConfig(): SquareConfig | null {
  const accessToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  const sandbox = (process.env.SQUARE_ENVIRONMENT ?? "").trim().toLowerCase() === "sandbox";
  return accessToken && locationId ? { accessToken, locationId, sandbox } : null;
}

export function requireSquare(): SquareConfig {
  const config = squareConfig();
  if (!config) throw new ServiceUnavailableException("Square is not set up on the server (SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID).");
  return config;
}

export function squareWebhookKey(): string | null {
  return process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim() || null;
}

/** Currencies without cents: Square takes their amount as is. */
const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "XOF", "XAF", "UGX", "PYG"]);

/** 12.5 USD → 1250 (Square's smallest unit). */
export function toMinorUnits(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(amount) : Math.round(amount * 100);
}

/**
 * x-square-hmacsha256-signature: Base64(HMAC-SHA256(signature key, notification URL + raw body)). The URL must be
 * exactly the one in the webhook subscription.
 */
export function squareSignature(key: string, url: string, rawBody: string | Buffer): string {
  return createHmac("sha256", key).update(url).update(rawBody).digest("base64");
}

export function validSquareRequest(key: string, url: string, rawBody: Buffer, signature: string | undefined): boolean {
  return Boolean(signature) && safeEqual(signature!, squareSignature(key, url, rawBody));
}

function base(config: SquareConfig): string {
  const configured = process.env.SQUARE_API_BASE?.trim();
  return (configured || (config.sandbox ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com")).replace(/\/+$/, "");
}

interface SquareError {
  code?: string;
  detail?: string;
  field?: string;
}

async function call<T>(config: SquareConfig, method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base(config)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Square-Version": process.env.SQUARE_API_VERSION?.trim() || "2025-01-23",
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new BadGatewayException(`Could not reach Square (${error instanceof Error ? error.message : String(error)}).`);
  }
  const data = (await response.json().catch(() => ({}))) as T & { errors?: SquareError[] };
  if (!response.ok) {
    const first = data.errors?.[0];
    throw new BadGatewayException(`Square refused it: ${first?.detail ?? first?.code ?? response.status}`);
  }
  return data;
}

export interface CreatedLink {
  id: string;
  url: string;
  orderId: string;
}

/** A Square-hosted page where the customer pays `amount` once, by card (or Apple Pay, Google Pay, Cash App…). */
export async function createPaymentLink(
  config: SquareConfig,
  input: { idempotencyKey: string; name: string; amount: number; currency: string; note: string; buyerEmail?: string | null; redirectUrl?: string },
): Promise<CreatedLink> {
  const data = await call<{ payment_link?: { id: string; url: string; long_url?: string; order_id: string } }>(config, "POST", "/v2/online-checkout/payment-links", {
    idempotency_key: input.idempotencyKey,
    quick_pay: {
      name: input.name.slice(0, 255),
      price_money: { amount: toMinorUnits(input.amount, input.currency), currency: input.currency.toUpperCase() },
      location_id: config.locationId,
    },
    payment_note: input.note.slice(0, 500),
    ...(input.redirectUrl ? { checkout_options: { redirect_url: input.redirectUrl } } : {}),
    ...(input.buyerEmail ? { pre_populated_data: { buyer_email: input.buyerEmail } } : {}),
  });
  const link = data.payment_link;
  if (!link?.id || !link.url || !link.order_id) throw new BadGatewayException("Square did not return a payment link.");
  return { id: link.id, url: link.url, orderId: link.order_id };
}

/** Deletes the link: its page stops taking payments and Square cancels its order. A link already gone is fine. */
export async function deletePaymentLink(config: SquareConfig, linkId: string): Promise<void> {
  try {
    await call(config, "DELETE", `/v2/online-checkout/payment-links/${encodeURIComponent(linkId)}`);
  } catch (error) {
    if (error instanceof BadGatewayException && /NOT_FOUND|404/.test(error.message)) return;
    throw error;
  }
}

export interface OrderPayment {
  paid: boolean;
  paymentId: string | null;
}

/** Whether the link's order was paid: Square records the payment as a tender and nothing is left to pay. */
export async function orderPayment(config: SquareConfig, orderId: string): Promise<OrderPayment> {
  const data = await call<{
    order?: { state?: string; tenders?: Array<{ payment_id?: string; id?: string }>; net_amount_due_money?: { amount?: number } };
  }>(config, "GET", `/v2/orders/${encodeURIComponent(orderId)}`);
  const order = data.order;
  const tender = order?.tenders?.[0];
  const due = order?.net_amount_due_money?.amount;
  const paid = Boolean(order) && (order!.state === "COMPLETED" || (Boolean(tender) && (due === undefined || due === 0)));
  return { paid, paymentId: tender?.payment_id ?? tender?.id ?? null };
}

/** The part of a Square webhook event the CRM reads (payment.created and payment.updated). */
export interface SquarePaymentEvent {
  type?: string;
  event_id?: string;
  data?: { object?: { payment?: { id?: string; order_id?: string; status?: string; receipt_url?: string; created_at?: string } } };
}
