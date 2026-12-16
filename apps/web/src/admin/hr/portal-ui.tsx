"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { RECEIPT_ACCEPT, type Announcement, type AttendanceDay, type PaperSize, type Reimbursement } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ErrorNotice, FormError, LoadingRows, Modal, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";
import { DayEvents, DayFlags } from "./attendance-ui";
import { Section, useMoney } from "./hr-ui";

/** Today in the browser's calendar, or some days earlier. */
export const isoDay = (daysAgo = 0) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

// ---- Paystub PDFs ----

/** Opens or saves the PDF, on the paper size the reader prints on. */
export function PaystubButtons({ payslipId, currency }: { payslipId: string; currency: string }) {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const [size, setSize] = useState<PaperSize>(currency === "USD" ? "letter" : "a4");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="paper-size" className="sr-only">
        {t("paperSize")}
      </label>
      <Select id="paper-size" value={size} onChange={(v) => setSize(v as PaperSize)} className="!w-auto !py-1.5 text-sm">
        <option value="letter">{t("paper.letter")}</option>
        <option value="a4">{t("paper.a4")}</option>
      </Select>
      <a href={api.hr.paystubUrl(payslipId, size)} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">
        <Icon name="document" className="h-4 w-4" />
        {t("openPdf")}
      </a>
      <a href={api.hr.paystubUrl(payslipId, size, true)} className="btn btn-primary btn-sm">
        {th("download")}
      </a>
    </div>
  );
}

// ---- Announcements ----

export function AnnouncementText({ item }: { item: Announcement }) {
  const t = useTranslations("portal");
  const format = useFormat();
  return (
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        {item.title}
        {item.isPinned && <Badge tone="brand">{t("pinned")}</Badge>}
        {item.expired && <Badge>{t("expired")}</Badge>}
      </p>
      <p className="mt-1 whitespace-pre-line break-words text-sm">{item.body}</p>
      <p className="mt-1.5 text-xs text-text-muted">{[format.date(item.createdAt), item.createdBy, item.department?.name].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

/** News from HR. Nothing is shown when there is none. */
export function MyNews() {
  const t = useTranslations("portal");
  const news = useLoad(() => api.hr.myAnnouncements(), []);
  if (news.error) return <ErrorNotice message={news.error.message} onRetry={news.reload} />;
  if (!news.data?.length) return null;
  return (
    <Section title={t("news")}>
      <ul className="flex flex-col divide-y">
        {news.data.map((item) => (
          <li key={item.id} className="py-3 first:pt-0 last:pb-0">
            <AnnouncementText item={item} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---- Own attendance ----

const RANGES = [14, 30, 60] as const;

/** The person's own days: every punch, with its photo. */
export function MyAttendance() {
  const t = useTranslations("portal");
  const format = useFormat();
  const [days, setDays] = useState("14");
  const history = useLoad(() => api.hr.myDays({ from: isoDay(Number(days)), to: isoDay() }), [days]);
  return (
    <Section
      title={t("attendance")}
      actions={
        <>
          <label htmlFor="my-days" className="sr-only">
            {t("range")}
          </label>
          <Select id="my-days" value={days} onChange={setDays} className="!w-auto !py-1.5 text-sm">
            {RANGES.map((n) => (
              <option key={n} value={String(n)}>
                {t("lastDays", { count: n })}
              </option>
            ))}
          </Select>
        </>
      }
    >
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("attendanceHint")}</p>
      {history.error ? (
        <ErrorNotice message={history.error.message} onRetry={history.reload} />
      ) : !history.data ? (
        <LoadingRows rows={4} />
      ) : history.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noAttendance")}</p>
      ) : (
        <ul className="divide-y">
          {history.data.map((day) => (
            <li key={day.workDate} className="flex flex-col gap-2 py-3">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                {format.date(day.workDate)}
                <DayFlags day={day} />
              </p>
              <DayEvents day={day} />
              <DayPhotos day={day} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function DayPhotos({ day }: { day: AttendanceDay }) {
  const t = useTranslations("attendance");
  const format = useFormat();
  const photos = day.events.filter((e) => e.hasPhoto);
  if (photos.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {photos.map((e) => {
        const label = `${t(`kind.${e.kind}`)} ${format.timeIn(e.at, day.timeZone)}`;
        return (
          <li key={e.id}>
            {/* eslint-disable-next-line @next/next/no-img-element -- served by the API with the session cookie */}
            <img src={api.hr.attendancePhotoUrl(e.id)} alt={label} title={label} loading="lazy" className="h-14 w-[4.5rem] rounded-lg border object-cover" />
          </li>
        );
      })}
    </ul>
  );
}

// ---- Salary history ----

export function MySalaryHistory() {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const history = useLoad(() => api.hr.mySalaryHistory(), []);
  return (
    <Section title={t("salaryHistory")}>
      {history.error ? (
        <ErrorNotice message={history.error.message} onRetry={history.reload} />
      ) : !history.data ? (
        <LoadingRows rows={2} />
      ) : history.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noSalaryHistory")}</p>
      ) : (
        <ol className="divide-y">
          {history.data.map((s) => {
            const amount = money(s.payRate, s.currency);
            return (
              <li key={s.id} className="py-2.5 text-sm">
                <p className="font-semibold tabular-nums">{s.payType === "HOURLY" ? th("perHour", { amount }) : th("perYear", { amount })}</p>
                <p className="text-xs text-text-muted">
                  {th("history.effective", { date: format.date(s.effectiveDate) })} · {th(`payFrequency.${s.payFrequency}`)}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}

// ---- Reimbursements ----

const TONE: Record<Reimbursement["status"], Tone> = { PENDING: "warning", APPROVED: "info", REFUSED: "error", CANCELLED: "neutral" };

/** Waiting, approved (then in a pay run, then paid), refused or cancelled. */
export function ReimbursementBadge({ item }: { item: Reimbursement }) {
  const t = useTranslations("portal");
  const format = useFormat();
  if (item.paidOn) return <Badge tone="success">{t("paid", { date: format.date(item.paidOn) })}</Badge>;
  if (item.inPayRun) return <Badge tone="info">{t("inPayRun")}</Badge>;
  return <Badge tone={TONE[item.status]}>{t(`reimbursementStatus.${item.status}`)}</Badge>;
}

export function ReceiptLink({ item }: { item: Reimbursement }) {
  const t = useTranslations("portal");
  if (!item.hasReceipt) return <span className="text-xs text-text-faint">{t("noReceipt")}</span>;
  return (
    <a href={api.hr.receiptUrl(item.id)} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand-text hover:underline">
      {t("openReceipt")}
    </a>
  );
}

export function MyReimbursements({ canAsk }: { canAsk: boolean }) {
  const t = useTranslations("portal");
  const tm = useTranslations("myHr");
  const format = useFormat();
  const money = useMoney();
  const list = useLoad(() => api.hr.myReimbursements(), []);
  const [asking, setAsking] = useState(false);
  const cancel = useSubmit();

  async function takeBack(id: string) {
    const done = await cancel.submit(async () => {
      await api.hr.cancelReimbursement(id);
      return true;
    });
    if (done) void list.reload();
  }

  return (
    <Section
      title={t("reimbursements")}
      actions={
        canAsk && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setAsking(true)}>
            <Icon name="plus" className="h-4 w-4" />
            {t("askReimbursement")}
          </button>
        )
      }
    >
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("reimbursementsHint")}</p>
      <FormError message={cancel.formError} />
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : list.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noReimbursements")}</p>
      ) : (
        <ul className="divide-y">
          {list.data.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">{item.description}</p>
                <p className="text-xs text-text-muted">
                  {format.date(item.expenseDate)} · <ReceiptLink item={item} />
                </p>
                {item.decisionNote && <p className="mt-0.5 text-xs text-text-muted">“{item.decisionNote}”</p>}
              </div>
              <span className="font-semibold tabular-nums">{money(item.amount, item.currency)}</span>
              <ReimbursementBadge item={item} />
              {item.status === "PENDING" && (
                <button type="button" className="text-xs font-semibold text-brand-text hover:underline" disabled={cancel.pending} onClick={() => void takeBack(item.id)}>
                  {tm("cancel")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <AskDialog
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            void list.reload();
          }}
        />
      )}
    </Section>
  );
}

function AskDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations("portal");
  const tm = useTranslations("myHr");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const [values, setValues] = useState({ amount: "", expenseDate: isoDay(), description: "" });
  const [receipt, setReceipt] = useState<File | null>(null);
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await form.submit(() => api.hr.requestReimbursement(values, receipt))) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("askReimbursement")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="reimbursement-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : tm("send")}
          </button>
        </>
      }
    >
      <form id="reimbursement-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="rb-description" label={t("whatFor")} hint={t("whatForHint")} error={form.errorFor("description")}>
          <Input id="rb-description" value={values.description} maxLength={200} onChange={(e) => setValues({ ...values, description: e.target.value })} invalid={!!form.errorFor("description")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="rb-amount" label={th("amount")} error={form.errorFor("amount")}>
            <Input id="rb-amount" inputMode="decimal" value={values.amount} onChange={(e) => setValues({ ...values, amount: e.target.value.replace(",", ".") })} invalid={!!form.errorFor("amount")} />
          </Field>
          <Field htmlFor="rb-date" label={t("expenseDate")} error={form.errorFor("expenseDate")}>
            <DateInput id="rb-date" value={values.expenseDate} onChange={(expenseDate) => setValues({ ...values, expenseDate })} invalid={!!form.errorFor("expenseDate")} />
          </Field>
        </div>
        <Field htmlFor="rb-file" label={t("receipt")} optionalLabel={tc("optional")} hint={t("receiptHint")} error={form.errorFor("file")}>
          <div className="flex flex-wrap items-center gap-3">
            <input id="rb-file" type="file" accept={RECEIPT_ACCEPT} className="peer sr-only" onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
            <label htmlFor="rb-file" className="btn btn-outline btn-sm cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-brand">
              <Icon name="upload" className="h-4 w-4" />
              {t("chooseFile")}
            </label>
            {receipt && <span className="min-w-0 truncate text-sm">{receipt.name}</span>}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
