"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  PAYMENT_METHODS,
  paymentNumber,
  type CrmLocale,
  CRM_LOCALES,
  type Payment,
  type PaymentMethod,
  type PaymentParty,
  type PaymentSetup,
  type PaymentStatus,
} from "@kouland/contracts";
import { ChoiceGroup, Field, Icon, Input, Textarea } from "@kouland/ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { LOCALE_NAMES } from "@/admin/locale";
import { CustomerPicker } from "@/admin/sales/customer-picker";
import { useCan, useSession } from "@/admin/session";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, Pagination, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = { PENDING: "warning", PAID: "success", CANCELLED: "neutral" };

/** Today in the browser's time zone, YYYY-MM-DD. */
const today = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

/** Payments with their actions. Filters come from the screen showing it (a customer's page, the Payments screen). */
export function PaymentList({
  party,
  status,
  q,
  customerId,
  employeeId,
  page,
  onPage,
  compact = false,
  setup,
}: {
  party?: PaymentParty;
  status?: PaymentStatus;
  q?: string;
  customerId?: string;
  employeeId?: string;
  page: number;
  onPage: (page: number) => void;
  compact?: boolean;
  setup?: PaymentSetup;
}) {
  const t = useTranslations("payments");
  const list = useLoad(() => api.payments.list({ party, status, q, customerId, employeeId, page, pageSize: compact ? 10 : 25 }), [party, status, q, customerId, employeeId, page, compact]);

  if (list.error) return <ErrorNotice message={list.error.message} onRetry={list.reload} />;
  if (!list.data) return <LoadingRows rows={compact ? 3 : 6} />;
  if (list.data.items.length === 0) {
    return compact ? <p className="text-sm text-text-muted">{t("noneYet")}</p> : <div className="card"><EmptyState icon="money" title={t("empty")} body={t("emptyBody")} /></div>;
  }

  const replace = (payment: Payment) => list.setData({ ...list.data!, items: list.data!.items.map((p) => (p.id === payment.id ? payment : p)) });
  const removed = (id: string) => list.setData({ ...list.data!, items: list.data!.items.filter((p) => p.id !== id), total: list.data!.total - 1 });

  return (
    <>
      <ul className={compact ? "divide-y rounded-xl border" : "card divide-y"}>
        {list.data.items.map((payment) => (
          <PaymentRow key={payment.id} payment={payment} onChange={replace} onRemoved={removed} showParty={!customerId && !employeeId} setup={setup} />
        ))}
      </ul>
      {list.data.total > list.data.pageSize && (
        <div className="mt-4">
          <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={onPage} />
        </div>
      )}
    </>
  );
}

function PaymentRow({
  payment,
  onChange,
  onRemoved,
  showParty,
  setup,
}: {
  payment: Payment;
  onChange: (payment: Payment) => void;
  onRemoved: (id: string) => void;
  showParty: boolean;
  setup?: PaymentSetup;
}) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const format = useFormat();
  const { can } = useCan();
  const action = useSubmit();
  const [dialog, setDialog] = useState<"paid" | "send" | "cancel" | "delete" | null>(null);
  const [copied, setCopied] = useState(false);
  const canEdit = can("PAYMENTS", "EDIT") && (payment.party === "CUSTOMER" || can("PAYROLL", "EDIT"));
  const pending = payment.status === "PENDING";
  const href = payment.customer ? `/admin/customers/${payment.customer.id}` : payment.employee ? `/admin/hr/employees/${payment.employee.id}` : null;

  async function run(work: () => Promise<Payment>) {
    const saved = await action.submit(work);
    if (saved) {
      onChange(saved);
      setDialog(null);
    }
  }

  async function copy() {
    if (!payment.payUrl) return;
    try {
      await navigator.clipboard.writeText(payment.payUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt(t("copyPrompt"), payment.payUrl);
    }
  }

  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
      <span className={`mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-full border ${payment.status === "PAID" ? "text-success" : "text-text-muted"}`}>
        <Icon name={payment.party === "EMPLOYEE" ? "idcard" : "money"} className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-display text-base font-bold">{format.money(payment.amount, payment.currency)}</span>
          <Badge tone={PAYMENT_STATUS_TONE[payment.status]}>{t(`status.${payment.status}`)}</Badge>
          <span className="text-xs text-text-muted">{t(`party.${payment.party}`)}</span>
          {payment.provider === "SQUARE" && <Badge tone="info">Square</Badge>}
        </p>
        <p className="mt-0.5 text-sm">
          <span className="text-text-faint">{paymentNumber(payment.number)} · </span>
          {payment.description}
          {showParty && (
            <>
              <span className="text-text-faint"> · </span>
              {href ? (
                <Link href={href} className="font-semibold hover:text-brand-text">
                  {payment.partyName}
                </Link>
              ) : (
                <span className="font-semibold">{payment.partyName}</span>
              )}
            </>
          )}
        </p>
        <p className="mt-0.5 text-xs text-text-faint">
          {payment.status === "PAID"
            ? t("paidLine", { date: format.date(payment.paidOn), method: payment.method ? t(`method.${payment.method}`) : "—" })
            : payment.status === "CANCELLED"
              ? t("cancelledLine", { date: format.date(payment.cancelledAt) })
              : payment.provider === "SQUARE"
                ? payment.sentAt
                  ? t("sentLine", { date: format.dateTime(payment.sentAt) })
                  : t("waitingLink")
                : t("waitingManual")}
          {payment.reference ? ` · ${t("referenceShort", { reference: payment.reference })}` : ""}
          {` · ${t("createdLine", { date: format.date(payment.createdAt), by: payment.createdBy?.name ?? "—" })}`}
        </p>
        {payment.notes && <p className="mt-1 whitespace-pre-line text-xs text-text-muted">{payment.notes}</p>}
        {action.formError && !dialog && <p className="field-error mt-1">{action.formError}</p>}
      </div>
      <div className="flex flex-wrap gap-1.5 sm:max-w-[22rem] sm:justify-end">
        {payment.payUrl && (
          <>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => void copy()}>
              <Icon name={copied ? "check" : "document"} className="h-4 w-4" />
              {copied ? t("copied") : t("copyLink")}
            </button>
            <a href={payment.payUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <Icon name="arrow" className="h-4 w-4" />
              {t("openLink")}
            </a>
          </>
        )}
        {payment.receiptUrl && (
          <a href={payment.receiptUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
            <Icon name="document" className="h-4 w-4" />
            {t("receipt")}
          </a>
        )}
        {pending && canEdit && payment.provider === "SQUARE" && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog("send")}>
            <Icon name="mail" className="h-4 w-4" />
            {payment.sentAt ? t("resend") : t("emailLink")}
          </button>
        )}
        {pending && payment.provider === "SQUARE" && setup?.square.enabled && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={action.pending} onClick={() => void run(() => api.payments.refresh(payment.id))}>
            <Icon name="clock" className="h-4 w-4" />
            {action.pending && !dialog ? tc("working") : t("checkSquare")}
          </button>
        )}
        {pending && canEdit && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog("paid")}>
            <Icon name="check" className="h-4 w-4" />
            {t("markPaid")}
          </button>
        )}
        {pending && canEdit && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDialog("cancel")}>
            <Icon name="close" className="h-4 w-4" />
            {t("cancelPayment")}
          </button>
        )}
        {can("PAYMENTS", "MANAGE") && (payment.party === "CUSTOMER" || can("PAYROLL", "EDIT")) && (
          <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={tc("delete")} onClick={() => setDialog("delete")}>
            <Icon name="trash" className="h-4 w-4" />
          </button>
        )}
      </div>

      {dialog === "paid" && <MarkPaidDialog payment={payment} onClose={() => setDialog(null)} onSaved={(saved) => { onChange(saved); setDialog(null); }} />}
      {dialog === "send" && <SendLinkDialog payment={payment} onClose={() => setDialog(null)} onSent={(saved) => { onChange(saved); setDialog(null); }} />}
      <ConfirmDialog
        open={dialog === "cancel"}
        title={t("cancelTitle", { number: paymentNumber(payment.number) })}
        body={payment.provider === "SQUARE" ? t("cancelBodySquare") : t("cancelBody")}
        confirmLabel={t("cancelPayment")}
        pending={action.pending}
        error={action.formError}
        onConfirm={() => void run(() => api.payments.cancel(payment.id))}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title={t("deleteTitle", { number: paymentNumber(payment.number) })}
        body={t("deleteBody")}
        confirmLabel={tc("delete")}
        pending={action.pending}
        error={action.formError}
        onConfirm={() =>
          void action
            .submit(async () => {
              await api.payments.remove(payment.id);
              return true;
            })
            .then((done) => done && onRemoved(payment.id))
        }
        onClose={() => setDialog(null)}
      />
    </li>
  );
}

function MethodSelect({ id, value, onChange, invalid }: { id: string; value: PaymentMethod | ""; onChange: (value: PaymentMethod) => void; invalid?: boolean }) {
  const t = useTranslations("payments");
  return (
    <Select id={id} value={value} onChange={(v) => onChange(v as PaymentMethod)} invalid={invalid}>
      <option value="" disabled>
        {t("chooseMethod")}
      </option>
      {PAYMENT_METHODS.map((method) => (
        <option key={method} value={method}>
          {t(`method.${method}`)}
        </option>
      ))}
    </Select>
  );
}

/** A pending payment was paid outside the CRM. */
function MarkPaidDialog({ payment, onClose, onSaved }: { payment: Payment; onClose: () => void; onSaved: (payment: Payment) => void }) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const format = useFormat();
  const form = useSubmit();
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() => api.payments.markPaid(payment.id, { method: method as PaymentMethod, paidOn, reference }));
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("markPaidTitle", { number: paymentNumber(payment.number), amount: format.money(payment.amount, payment.currency) })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="mark-paid" className="btn btn-primary" disabled={form.pending || !method}>
            {form.pending ? tc("saving") : t("markPaid")}
          </button>
        </>
      }
    >
      <form id="mark-paid" onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
        <FormError message={form.formError} />
        {payment.provider === "SQUARE" && <p className="text-sm text-text-muted">{t("markPaidSquareHint")}</p>}
        <PaidFields method={method} setMethod={setMethod} paidOn={paidOn} setPaidOn={setPaidOn} reference={reference} setReference={setReference} errorFor={form.errorFor} />
      </form>
    </Modal>
  );
}

function PaidFields({
  method,
  setMethod,
  paidOn,
  setPaidOn,
  reference,
  setReference,
  errorFor,
}: {
  method: PaymentMethod | "";
  setMethod: (value: PaymentMethod) => void;
  paidOn: string;
  setPaidOn: (value: string) => void;
  reference: string;
  setReference: (value: string) => void;
  errorFor: (field: string) => string | undefined;
}) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field htmlFor="method" label={t("methodLabel")} error={errorFor("method")}>
        <MethodSelect id="method" value={method} onChange={setMethod} invalid={Boolean(errorFor("method"))} />
      </Field>
      <Field htmlFor="paidOn" label={t("paidOn")} error={errorFor("paidOn")}>
        <Input id="paidOn" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} invalid={Boolean(errorFor("paidOn"))} />
      </Field>
      <div className="sm:col-span-2">
        <Field htmlFor="reference" label={t("reference")} optionalLabel={tc("optional")} hint={t("referenceHint")} error={errorFor("reference")}>
          <Input id="reference" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
    </div>
  );
}

function LocaleSelect({ id, value, onChange }: { id: string; value: CrmLocale; onChange: (value: CrmLocale) => void }) {
  return (
    <Select id={id} value={value} onChange={(v) => onChange(v as CrmLocale)}>
      {CRM_LOCALES.map((locale) => (
        <option key={locale} value={locale}>
          {LOCALE_NAMES[locale]}
        </option>
      ))}
    </Select>
  );
}

/** Emails the Square link to the customer. */
function SendLinkDialog({ payment, onClose, onSent }: { payment: Payment; onClose: () => void; onSent: (payment: Payment) => void }) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const { user } = useSession();
  const form = useSubmit();
  const [email, setEmail] = useState(payment.customerEmail ?? "");
  const [locale, setLocale] = useState<CrmLocale>(user.locale);

  async function send(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() => api.payments.send(payment.id, { email, locale }));
    if (saved) onSent(saved);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("sendTitle", { number: paymentNumber(payment.number) })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="send-link" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : t("send")}
          </button>
        </>
      }
    >
      <form id="send-link" onSubmit={(e) => void send(e)} className="flex flex-col gap-4">
        <FormError message={form.formError} />
        <p className="text-sm text-text-muted">{t("sendHint", { name: payment.partyName })}</p>
        <Field htmlFor="email" label={t("emailTo")} error={form.errorFor("email")}>
          <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={Boolean(form.errorFor("email"))} />
        </Field>
        <Field htmlFor="locale" label={t("emailLanguage")}>
          <LocaleSelect id="locale" value={locale} onChange={setLocale} />
        </Field>
      </form>
    </Modal>
  );
}

type How = "SQUARE" | "PENDING" | "PAID";

/**
 * Asks a customer to pay (a Square link, or recorded by hand) or records a payment to an employee. `customer` or
 * `employee` fixes who it is for (from their page).
 */
export function NewPaymentModal({
  open,
  onClose,
  onCreated,
  setup,
  customer,
  employee,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (payment: Payment) => void;
  setup: PaymentSetup | undefined;
  customer?: { id: string; name: string; email: string | null };
  employee?: { id: string; name: string; currency: string };
}) {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const { can } = useCan();
  const { user } = useSession();
  const form = useSubmit();
  const canEmployees = !customer && !employee && can("PAYROLL", "EDIT");
  const startParty: PaymentParty = employee ? "EMPLOYEE" : "CUSTOMER";
  const startCurrency = employee?.currency ?? "USD";
  const squareReady = Boolean(setup?.square.enabled);

  const [party, setParty] = useState<PaymentParty>(startParty);
  const [who, setWho] = useState<{ id: string; name: string } | null>(customer ? { id: customer.id, name: customer.name } : null);
  const [employeeId, setEmployeeId] = useState(employee?.id ?? "");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(startCurrency);
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [how, setHow] = useState<How>(squareReady ? "SQUARE" : "PAID");
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [paidOn, setPaidOn] = useState(today());
  const [reference, setReference] = useState("");
  const [sendEmail, setSendEmail] = useState(Boolean(customer?.email));
  const [locale, setLocale] = useState<CrmLocale>(user.locale);
  const [created, setCreated] = useState<Payment | null>(null);
  const [copied, setCopied] = useState(false);
  const employees = useLoad(() => (canEmployees && party === "EMPLOYEE" ? api.hr.employeeOptions() : Promise.resolve(null)), [canEmployees, party]);

  // A fresh form each time it opens.
  useEffect(() => {
    if (!open) return;
    setParty(startParty);
    setWho(customer ? { id: customer.id, name: customer.name } : null);
    setEmployeeId(employee?.id ?? "");
    setAmount("");
    setCurrency(startCurrency);
    setDescription("");
    setNotes("");
    setHow(squareReady ? "SQUARE" : "PAID");
    setMethod("");
    setPaidOn(today());
    setReference("");
    setSendEmail(Boolean(customer?.email));
    setCreated(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const effectiveHow: How = party === "EMPLOYEE" && how === "SQUARE" ? "PAID" : how;

  async function save(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() =>
      api.payments.create({
        party,
        customerId: party === "CUSTOMER" ? who?.id : undefined,
        employeeId: party === "EMPLOYEE" ? employeeId || undefined : undefined,
        amount,
        currency,
        description,
        notes,
        provider: effectiveHow === "SQUARE" ? "SQUARE" : "MANUAL",
        paid: effectiveHow === "PAID",
        method: effectiveHow === "PAID" && method ? method : undefined,
        paidOn: effectiveHow === "PAID" ? paidOn : undefined,
        reference: effectiveHow === "PAID" ? reference : undefined,
        sendEmail: effectiveHow === "SQUARE" && sendEmail,
        locale,
      }),
    );
    if (!saved) return;
    onCreated(saved);
    // A Square link: show it, to copy or check it was emailed. Otherwise done.
    if (saved.provider === "SQUARE") setCreated(saved);
    else onClose();
  }

  if (created) {
    const emailFailed = sendEmail && !created.sentAt;
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={t("linkReadyTitle", { number: paymentNumber(created.number) })}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {tc("close")}
          </button>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">
            {created.sentAt ? t("linkReadySent", { name: created.partyName }) : emailFailed ? t("linkReadyNotSent") : t("linkReadyCopy", { name: created.partyName })}
          </p>
          <div className="flex gap-2">
            <Input id="payUrl" readOnly value={created.payUrl ?? ""} onFocus={(e) => e.target.select()} />
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                void navigator.clipboard.writeText(created.payUrl ?? "").then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                })
              }
            >
              {copied ? t("copied") : t("copyLink")}
            </button>
          </div>
          {setup?.square.sandbox && <p className="text-xs text-warning">{t("sandboxHint")}</p>}
        </div>
      </Modal>
    );
  }

  const howChoices = [
    ...(party === "CUSTOMER"
      ? [
          {
            value: "SQUARE" as const,
            label: t("how.SQUARE"),
            description: squareReady ? t("howHint.SQUARE") : t("howHint.SQUARE_OFF"),
          },
        ]
      : []),
    { value: "PAID" as const, label: party === "CUSTOMER" ? t("how.PAID") : t("how.PAID_EMPLOYEE"), description: party === "CUSTOMER" ? t("howHint.PAID") : t("howHint.PAID_EMPLOYEE") },
    { value: "PENDING" as const, label: party === "CUSTOMER" ? t("how.PENDING") : t("how.PENDING_EMPLOYEE"), description: party === "CUSTOMER" ? t("howHint.PENDING") : t("howHint.PENDING_EMPLOYEE") },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={customer ? t("requestTitle", { name: customer.name }) : employee ? t("recordTitle", { name: employee.name }) : t("newTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="new-payment" className="btn btn-primary" disabled={form.pending || (effectiveHow === "SQUARE" && !squareReady)}>
            {form.pending ? tc("working") : effectiveHow === "SQUARE" ? t("createLink") : effectiveHow === "PAID" ? t("record") : t("createPending")}
          </button>
        </>
      }
    >
      <form id="new-payment" onSubmit={(e) => void save(e)} className="flex flex-col gap-5">
        <FormError message={form.formError} />

        {canEmployees && (
          <ChoiceGroup
            name="party"
            legend={t("whoLabel")}
            value={party}
            onChange={(value) => setParty(value)}
            choices={[
              { value: "CUSTOMER", label: t("party.CUSTOMER"), description: t("partyHint.CUSTOMER") },
              { value: "EMPLOYEE", label: t("party.EMPLOYEE"), description: t("partyHint.EMPLOYEE") },
            ]}
          />
        )}

        {party === "CUSTOMER" && !customer && (
          <Field htmlFor="customerId" label={t("customer")} error={form.errorFor("customerId")}>
            <CustomerPicker value={who} onChange={setWho} invalid={Boolean(form.errorFor("customerId"))} />
          </Field>
        )}
        {party === "EMPLOYEE" && !employee && (
          <Field htmlFor="employeeId" label={t("employee")} error={form.errorFor("employeeId")}>
            <Select id="employeeId" value={employeeId} onChange={setEmployeeId} invalid={Boolean(form.errorFor("employeeId"))}>
              <option value="">{employees.loading ? tc("working") : t("chooseEmployee")}</option>
              {employees.data?.employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </Select>
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field htmlFor="amount" label={t("amount")} error={form.errorFor("amount")}>
            <Input id="amount" inputMode="decimal" value={amount} placeholder="0.00" onChange={(e) => setAmount(e.target.value)} invalid={Boolean(form.errorFor("amount"))} />
          </Field>
          <Field htmlFor="currency" label={t("currency")} error={form.errorFor("currency")}>
            <Input id="currency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} invalid={Boolean(form.errorFor("currency"))} />
          </Field>
        </div>
        <Field htmlFor="description" label={t("description")} hint={party === "CUSTOMER" ? t("descriptionHint") : t("descriptionHintEmployee")} error={form.errorFor("description")}>
          <Input id="description" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} invalid={Boolean(form.errorFor("description"))} />
        </Field>

        <ChoiceGroup name="how" legend={party === "CUSTOMER" ? t("howLabel") : t("howLabelEmployee")} value={effectiveHow} onChange={setHow} choices={howChoices} columns={party === "CUSTOMER" ? 3 : 2} />
        {party === "CUSTOMER" && how === "SQUARE" && !squareReady && <p className="text-sm text-warning">{t("squareOff")}</p>}

        {effectiveHow === "SQUARE" && squareReady && (
          <div className="flex flex-col gap-3 rounded-xl border bg-surface-2/40 p-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
              {t("sendNow")}
            </label>
            {sendEmail && (
              <>
                {customer && !customer.email ? <p className="text-xs text-warning">{t("noCustomerEmail")}</p> : <p className="text-xs text-text-muted">{t("sendNowHint")}</p>}
                <Field htmlFor="newLocale" label={t("emailLanguage")}>
                  <LocaleSelect id="newLocale" value={locale} onChange={setLocale} />
                </Field>
              </>
            )}
          </div>
        )}
        {effectiveHow === "PAID" && <PaidFields method={method} setMethod={setMethod} paidOn={paidOn} setPaidOn={setPaidOn} reference={reference} setReference={setReference} errorFor={form.errorFor} />}

        <Field htmlFor="notes" label={t("notes")} optionalLabel={tc("optional")} hint={t("notesHint")} error={form.errorFor("notes")}>
          <Textarea id="notes" rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
