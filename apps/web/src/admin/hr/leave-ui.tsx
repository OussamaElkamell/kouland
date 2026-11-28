"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { LeaveRequest, LeaveType } from "@kouland/contracts";
import { Field, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useSubmit } from "@/admin/hooks";
import { FormError, Modal, Select } from "@/admin/ui";
import { api } from "@/lib/api";
import { LeaveDates } from "./hr-ui";

/** Approve or refuse, with an optional note to the employee. Also used on My HR by managers. */
export function DecisionDialog({ request, status, onClose, onDone }: { request: LeaveRequest; status: "APPROVED" | "REFUSED"; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const [note, setNote] = useState("");
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() => api.hr.decideLeave(request.id, { status, note }));
    if (done) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={status === "APPROVED" ? t("approveTitle", { name: request.employee.name }) : t("refuseTitle", { name: request.employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="decision-form" className={status === "APPROVED" ? "btn btn-primary" : "btn btn-danger-outline"} disabled={form.pending}>
            {form.pending ? tc("working") : status === "APPROVED" ? t("approve") : t("refuse")}
          </button>
        </>
      }
    >
      <form id="decision-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <FormError message={form.formError} />
        <p className="text-sm">
          {request.leaveType.name} · <LeaveDates request={request} />
        </p>
        {request.reason && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm">{request.reason}</p>}
        <Field htmlFor="decision-note" label={t("noteToEmployee")} optionalLabel={tc("optional")}>
          <Textarea id="decision-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

/** Type, dates and reason of a time-off request. Also used on My HR. */
export function LeaveFields({
  values,
  onChange,
  types,
  errorFor,
}: {
  values: { leaveTypeId: string; startDate: string; endDate: string; reason: string };
  onChange: (next: Partial<{ leaveTypeId: string; startDate: string; endDate: string; reason: string }>) => void;
  types: LeaveType[];
  errorFor: (field: string) => string | undefined;
}) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  return (
    <>
      <Field htmlFor="leave-type" label={t("leaveType")} error={errorFor("leaveTypeId")}>
        <Select id="leave-type" value={values.leaveTypeId} onChange={(v) => onChange({ leaveTypeId: v })} invalid={!!errorFor("leaveTypeId")}>
          <option value="">{t("choose")}</option>
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field htmlFor="leave-start" label={t("from")} error={errorFor("startDate")}>
          <DateInput id="leave-start" value={values.startDate} onChange={(v) => onChange({ startDate: v, endDate: values.endDate || v })} invalid={!!errorFor("startDate")} />
        </Field>
        <Field htmlFor="leave-end" label={t("to")} error={errorFor("endDate")}>
          <DateInput id="leave-end" value={values.endDate} onChange={(v) => onChange({ endDate: v })} invalid={!!errorFor("endDate")} />
        </Field>
      </div>
      <Field htmlFor="leave-reason" label={t("reason")} optionalLabel={tc("optional")}>
        <Textarea id="leave-reason" rows={2} value={values.reason} onChange={(e) => onChange({ reason: e.target.value })} />
      </Field>
    </>
  );
}
