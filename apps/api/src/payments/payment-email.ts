import type { CrmLocale } from "@kouland/contracts";
import { escapeHtml } from "../mail/escape-html";

const TEXT: Record<CrmLocale, { subject: (n: string) => string; hello: (n: string) => string; line: string; amount: string; pay: string; help: string; footer: string }> = {
  en: {
    subject: (n) => `Payment request ${n} from Kouland Technology`,
    hello: (n) => `Hello ${n},`,
    line: "Here is your payment request. You can pay it online, securely, through Square.",
    amount: "Amount",
    pay: "Pay now",
    help: "If the button does not work, copy this address into your browser:",
    footer: "Kouland Technology, Inc. — reply to this email if you have a question about this payment.",
  },
  fr: {
    subject: (n) => `Demande de paiement ${n} de Kouland Technology`,
    hello: (n) => `Bonjour ${n},`,
    line: "Voici votre demande de paiement. Vous pouvez la régler en ligne, en toute sécurité, via Square.",
    amount: "Montant",
    pay: "Payer maintenant",
    help: "Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :",
    footer: "Kouland Technology, Inc. — répondez à cet e-mail pour toute question sur ce paiement.",
  },
  es: {
    subject: (n) => `Solicitud de pago ${n} de Kouland Technology`,
    hello: (n) => `Hola ${n}:`,
    line: "Aquí está su solicitud de pago. Puede pagarla en línea, de forma segura, a través de Square.",
    amount: "Importe",
    pay: "Pagar ahora",
    help: "Si el botón no funciona, copie esta dirección en su navegador:",
    footer: "Kouland Technology, Inc. — responda a este correo si tiene alguna pregunta sobre este pago.",
  },
};

const INTL: Record<CrmLocale, string> = { en: "en-US", fr: "fr-FR", es: "es-ES" };

/** The email that sends a customer their Square payment link. */
export function buildPaymentEmail(input: {
  locale: CrmLocale;
  name: string;
  number: string;
  description: string;
  amount: number;
  currency: string;
  url: string;
}): { subject: string; html: string; text: string } {
  const t = TEXT[input.locale];
  const e = escapeHtml;
  const money = new Intl.NumberFormat(INTL[input.locale], { style: "currency", currency: input.currency }).format(input.amount);
  const subject = t.subject(input.number);
  const text = [t.hello(input.name), "", t.line, "", `${input.description}`, `${t.amount}: ${money}`, "", `${t.pay}: ${input.url}`, "", t.footer].join("\n");
  const html = `<!doctype html>
<html lang="${input.locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;">
      <tr><td style="padding:16px 32px;background:#D10F2C;background-image:linear-gradient(135deg,#E81C3A,#D10F2C 50%,#9E0A21);">
        <p style="margin:0;font-size:18px;font-weight:800;color:#ffffff;">Kouland Technology</p>
      </td></tr>
      <tr><td style="padding:28px 32px;">
        <p style="margin:0 0 12px;font-size:16px;color:#0f172a;">${e(t.hello(input.name))}</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#0f172a;">${e(t.line)}</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px;border:1px solid #e2e8f0;border-radius:12px;">
          <tr><td style="padding:16px 20px;">
            <p style="margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;">${e(input.number)}</p>
            <p style="margin:0 0 12px;font-size:15px;color:#0f172a;">${e(input.description)}</p>
            <p style="margin:0;font-size:13px;color:#64748b;">${e(t.amount)}</p>
            <p style="margin:0;font-size:24px;font-weight:800;color:#0f172a;">${e(money)}</p>
          </td></tr>
        </table>
        <table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border-radius:999px;background:#D10F2C;">
          <a href="${e(input.url)}" style="display:inline-block;padding:12px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${e(t.pay)}</a>
        </td></tr></table>
        <p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:#64748b;">${e(t.help)}<br><a href="${e(input.url)}" style="color:#64748b;word-break:break-all;">${e(input.url)}</a></p>
      </td></tr>
      <tr><td style="padding:16px 32px;border-top:1px solid #e2e8f0;">
        <p style="margin:0;font-size:12px;color:#94a3b8;">${e(t.footer)}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
  return { subject, html, text };
}
