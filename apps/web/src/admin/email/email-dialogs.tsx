"use client";

import type { FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EmailMessage, EmailSummary, Inbox } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { useFormat, useSubmit } from "@/admin/hooks";
import { FormError, Modal } from "@/admin/ui";

export interface Draft {
  inboxId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  replyToId?: string;
}

/** A reply to the message, from the inbox it is in. */
export function replyDraft(message: EmailMessage): Draft {
  const to = message.outgoing ? (message.to[0]?.email ?? "") : message.from.email;
  return { inboxId: message.inbox.id, to, cc: "", subject: /^re:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`, body: "", replyToId: message.id };
}

/** "Ann Lee <ann@x.com>" → a new customer prefilled with the name and address. */
export function newCustomerHref(address: { name: string | null; email: string }): string {
  const params = new URLSearchParams({ email: address.email, ...(address.name ? { name: address.name } : {}) });
  return `/admin/customers/new?${params}`;
}

/** One line of an email list: subject, date, who, the customer it is with, and the inbox. */
export function EmailRow({ item, onOpen, busy, showInbox }: { item: EmailSummary; onOpen: () => void; busy: boolean; showInbox: boolean }) {
  const t = useTranslations("email");
  const format = useFormat();
  const other = item.outgoing ? t("toLine", { to: item.to.map((a) => a.name || a.email).join(", ") }) : item.from.name || item.from.email;
  return (
    <button type="button" onClick={onOpen} className="flex w-full gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-surface-2" disabled={busy}>
      <Icon name={item.outgoing ? "arrow" : "mail"} className={`mt-0.5 h-4 w-4 flex-none ${item.outgoing ? "text-text-faint" : "text-brand-text"}`} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-sm font-semibold">{item.subject || t("noSubject")}</span>
          <span className="flex-none text-xs text-text-faint">{format.dateTime(item.date)}</span>
        </span>
        <span className="block truncate text-xs text-text-muted">
          {other} · {item.snippet}
        </span>
        {(showInbox || item.customer) && (
          <span className="mt-1 flex flex-wrap gap-1.5">
            {item.customer && <span className="rounded-md bg-brand/10 px-1.5 py-0.5 text-[0.7rem] font-semibold text-brand-text">{item.customer.name}</span>}
            {showInbox && <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[0.7rem] font-semibold text-text-muted">{item.inbox.name}</span>}
          </span>
        )}
      </span>
    </button>
  );
}

/** Reads one email. The email's own HTML is shown isolated: no scripts, no access to the CRM page. */
export function EmailReader({ message, onClose, onReply }: { message: EmailMessage | null; onClose: () => void; onReply?: (message: EmailMessage) => void }) {
  const t = useTranslations("email");
  const tc = useTranslations("common");
  const format = useFormat();
  const other = message ? (message.outgoing ? message.to[0] : message.from) : undefined;
  return (
    <Modal
      open={message !== null}
      onClose={onClose}
      title={message?.subject || t("noSubject")}
      wide
      footer={
        message && (
          <>
            {message.webLink && (
              <a href={message.webLink} target="_blank" rel="noopener noreferrer" className="btn btn-ghost mr-auto">
                {t("openInMailbox")}
              </a>
            )}
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {tc("close")}
            </button>
            {onReply && (
              <button type="button" className="btn btn-primary" onClick={() => onReply(message)}>
                {t("reply")}
              </button>
            )}
          </>
        )
      }
    >
      {message && (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <strong>{message.from.name || message.from.email}</strong> {message.from.name && <span className="text-text-muted">&lt;{message.from.email}&gt;</span>}
            <span className="block text-xs text-text-muted">
              {t("toLine", { to: message.to.map((a) => a.email).join(", ") })}
              {message.cc.length > 0 && ` · Cc: ${message.cc.map((a) => a.email).join(", ")}`} · {format.dateTime(message.date)} · {message.inbox.name}
            </span>
          </p>
          {message.customer ? (
            <p className="text-sm">
              <Link href={`/admin/customers/${message.customer.id}`} className="font-semibold text-brand-text hover:underline">
                {t("openCustomer", { name: message.customer.name })}
              </Link>
            </p>
          ) : (
            other?.email && (
              <p className="text-sm text-text-muted">
                {t("unknownSender")}{" "}
                <Link href={newCustomerHref(other)} className="font-semibold text-brand-text hover:underline">
                  {t("addAsCustomer")}
                </Link>
              </p>
            )
          )}
          {message.html ? (
            <iframe title={message.subject} sandbox="" srcDoc={message.html} className="h-[55vh] w-full rounded-lg border bg-white" />
          ) : (
            <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-4 font-sans text-sm">{message.text ?? message.snippet}</pre>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Writes a new email or a reply, from one of the inboxes the person may use. */
export function EmailComposer({
  draft,
  inboxes,
  onChange,
  onClose,
  onSend,
}: {
  draft: Draft | null;
  inboxes: Inbox[];
  onChange: (draft: Draft) => void;
  onClose: () => void;
  onSend: (draft: Draft) => Promise<void>;
}) {
  const t = useTranslations("email");
  const tc = useTranslations("common");
  const send = useSubmit();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const done = await send.submit(async () => {
      await onSend(draft);
      return true;
    });
    if (done) onClose();
  }

  const usable = inboxes.filter((inbox) => !inbox.needsReconnect);
  return (
    <Modal
      open={draft !== null}
      onClose={onClose}
      title={draft?.replyToId ? t("reply") : t("new")}
      wide
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="email-form" className="btn btn-primary" disabled={send.pending || !draft?.inboxId}>
            {send.pending ? tc("working") : t("send")}
          </button>
        </>
      }
    >
      {draft && (
        <form id="email-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormError message={send.formError} />
          <Field htmlFor="email-from" label={t("from")} hint={draft.replyToId ? t("replyFromHint") : undefined}>
            <select id="email-from" className="select" value={draft.inboxId} onChange={(e) => onChange({ ...draft, inboxId: e.target.value })} disabled={Boolean(draft.replyToId)}>
              {usable.map((inbox) => (
                <option key={inbox.id} value={inbox.id}>
                  {inbox.name} · {inbox.address}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field htmlFor="email-to" label={t("to")} error={send.errorFor("to")}>
              <Input id="email-to" type="email" value={draft.to} onChange={(e) => onChange({ ...draft, to: e.target.value })} invalid={!!send.errorFor("to")} />
            </Field>
            <Field htmlFor="email-cc" label="Cc" optionalLabel={tc("optional")} error={send.errorFor("cc")}>
              <Input id="email-cc" value={draft.cc} onChange={(e) => onChange({ ...draft, cc: e.target.value })} invalid={!!send.errorFor("cc")} />
            </Field>
          </div>
          <Field htmlFor="email-subject" label={t("subject")} error={send.errorFor("subject")}>
            <Input id="email-subject" value={draft.subject} onChange={(e) => onChange({ ...draft, subject: e.target.value })} invalid={!!send.errorFor("subject")} />
          </Field>
          <Field htmlFor="email-body" label={t("message")} hint={draft.replyToId ? t("replyHint") : undefined} error={send.errorFor("body")}>
            <Textarea id="email-body" rows={10} value={draft.body} onChange={(e) => onChange({ ...draft, body: e.target.value })} invalid={!!send.errorFor("body")} />
          </Field>
        </form>
      )}
    </Modal>
  );
}
