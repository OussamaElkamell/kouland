"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EmailMessage, EmailSummary } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { ErrorNotice, LoadingRows } from "@/admin/ui";
import { api } from "@/lib/api";
import { EmailComposer, EmailReader, EmailRow, replyDraft, type Draft } from "./email-dialogs";

/**
 * Emails between the customer's addresses and the company's shared inboxes the person may use, read live from
 * Gmail or Outlook, with Reply and New email.
 */
export function CustomerEmails({ customerId, defaultTo, canSend, onSent }: { customerId: string; defaultTo: string | null; canSend: boolean; onSent: () => void }) {
  const t = useTranslations("email");
  const tc = useTranslations("common");
  const { isAdmin } = useCan();
  const emails = useLoad(() => api.email.forCustomer(customerId), [customerId]);
  const [reading, setReading] = useState<EmailMessage | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const inboxes = emails.data?.inboxes ?? [];
  const usable = inboxes.filter((inbox) => !inbox.needsReconnect);

  async function open(item: EmailSummary) {
    setLoadingId(item.id);
    setReadError(null);
    try {
      setReading(await api.email.message(item.inbox.id, item.id));
    } catch (error) {
      setReadError(error instanceof Error ? error.message : tc("close"));
    } finally {
      setLoadingId(null);
    }
  }

  async function send(next: Draft) {
    await api.email.sendToCustomer(customerId, next);
    onSent();
    void emails.reload();
  }

  let content;
  if (emails.error) {
    content = <ErrorNotice message={emails.error.message} onRetry={emails.reload} />;
  } else if (!emails.data) {
    content = <LoadingRows rows={3} />;
  } else if (inboxes.length === 0) {
    content = (
      <p className="text-sm text-text-muted">
        {t("noInboxes")}{" "}
        {isAdmin && (
          <Link href="/admin/settings/emails" className="font-semibold text-brand-text hover:underline">
            {t("connectInboxes")}
          </Link>
        )}
      </p>
    );
  } else if (emails.data.addresses.length === 0) {
    content = <p className="text-sm text-text-muted">{t("noAddress")}</p>;
  } else if (emails.data.items.length === 0) {
    content = <p className="text-sm text-text-muted">{t("none", { addresses: emails.data.addresses.join(", ") })}</p>;
  } else {
    content = (
      <ul className="-mx-2 flex flex-col">
        {emails.data.items.map((item) => (
          <li key={`${item.inbox.id}:${item.id}`}>
            {/* Already on the customer's page: no customer label, only the inbox when there are several. */}
            <EmailRow item={{ ...item, customer: null }} onOpen={() => void open(item)} busy={loadingId !== null} showInbox={inboxes.length > 1} />
          </li>
        ))}
      </ul>
    );
  }

  const failed = emails.data?.failed ?? [];
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold">{t("title")}</h2>
        {canSend && usable.length > 0 && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDraft({ inboxId: usable[0]!.id, to: defaultTo ?? emails.data?.addresses[0] ?? "", cc: "", subject: "", body: "" })}>
            <Icon name="mail" className="h-4 w-4" />
            {t("new")}
          </button>
        )}
      </div>
      {failed.length > 0 && <p className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm">{t("inboxFailed", { names: failed.map((f) => f.name).join(", ") })}</p>}
      {readError && <ErrorNotice message={readError} />}
      {content}

      <EmailReader
        message={reading}
        onClose={() => setReading(null)}
        onReply={
          canSend
            ? (message) => {
                setReading(null);
                setDraft(replyDraft(message));
              }
            : undefined
        }
      />
      <EmailComposer draft={draft} inboxes={inboxes} onChange={setDraft} onClose={() => setDraft(null)} onSend={send} />
    </section>
  );
}
