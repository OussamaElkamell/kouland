"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { EmailMessage, EmailSummary, Inbox } from "@kouland/contracts";
import { Icon, Input } from "@kouland/ui";
import { EmailComposer, EmailReader, EmailRow, replyDraft, type Draft } from "@/admin/email/email-dialogs";
import { useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { EmptyState, ErrorNotice, LoadingRows, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

/** The company's shared inboxes: each email shows the customer it is with, and unknown senders can be added. */
export default function EmailsPage() {
  return (
    <Suspense fallback={<LoadingRows rows={8} />}>
      <Emails />
    </Suspense>
  );
}

function Emails() {
  const t = useTranslations("email");
  const router = useRouter();
  const params = useSearchParams();
  const { can, isAdmin } = useCan();
  const canSend = can("CUSTOMERS", "EDIT");
  const inboxes = useLoad(() => api.email.inboxes(), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sentNotice, setSentNotice] = useState(false);

  const list = inboxes.data?.items ?? [];
  const current = list.find((inbox) => inbox.id === params.get("inbox")) ?? list[0] ?? null;
  const select = (id: string) => router.replace(`/admin/emails?inbox=${id}`);

  if (inboxes.error) return <ErrorNotice message={inboxes.error.message} onRetry={inboxes.reload} />;
  if (!inboxes.data) return <LoadingRows rows={8} />;

  return (
    <>
      <PageHeader
        title={t("pageTitle")}
        subtitle={t("pageSubtitle")}
        actions={
          canSend && current && !current.needsReconnect ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setDraft({ inboxId: current.id, to: "", cc: "", subject: "", body: "" })}>
              <Icon name="mail" className="h-4 w-4" />
              {t("new")}
            </button>
          ) : undefined
        }
      />
      {list.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="mail"
            title={t("noInboxesTitle")}
            body={isAdmin ? t("noInboxesAdmin") : t("noInboxes")}
            action={
              isAdmin ? (
                <Link href="/admin/settings/emails" className="btn btn-primary btn-sm">
                  {t("connectInboxes")}
                </Link>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          {list.length > 1 && (
            <div className="mb-4 flex flex-wrap gap-1" role="tablist" aria-label={t("inboxes")}>
              {list.map((inbox) => (
                <button key={inbox.id} type="button" role="tab" aria-selected={inbox.id === current?.id} className={`btn btn-sm ${inbox.id === current?.id ? "btn-primary" : "btn-ghost"}`} onClick={() => select(inbox.id)}>
                  {inbox.name}
                  {inbox.needsReconnect && <span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
          {sentNotice && <p className="mb-3 rounded-lg bg-success/10 px-3 py-2 text-sm">{t("sent")}</p>}
          {current && <InboxList key={current.id} inbox={current} inboxes={list} canSend={canSend} openId={params.get("message")} onReply={(d) => setDraft(d)} />}
        </>
      )}
      <EmailComposer
        draft={draft}
        inboxes={list}
        onChange={setDraft}
        onClose={() => setDraft(null)}
        onSend={async (next) => {
          const { inboxId, ...input } = next;
          await api.email.send(inboxId, input);
          setSentNotice(true);
        }}
      />
    </>
  );
}

function InboxList({ inbox, canSend, openId, onReply }: { inbox: Inbox; inboxes: Inbox[]; canSend: boolean; openId: string | null; onReply: (draft: Draft) => void }) {
  const t = useTranslations("email");
  const tc = useTranslations("common");
  const { isAdmin } = useCan();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<EmailSummary[] | null>(null);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reading, setReading] = useState<EmailMessage | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const load = useCallback(
    async (page?: string) => {
      setError(null);
      if (page) setLoadingMore(true);
      else setItems(null);
      try {
        const result = await api.email.messages(inbox.id, { q: q || undefined, page });
        setItems((before) => (page ? [...(before ?? []), ...result.items] : result.items));
        setNextPage(result.nextPage);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        if (!page) setItems([]);
      } finally {
        setLoadingMore(false);
      }
    },
    [inbox.id, q],
  );

  useEffect(() => {
    if (!inbox.needsReconnect) void load();
  }, [inbox.needsReconnect, load]);

  const open = useCallback(
    async (id: string) => {
      setOpening(id);
      setError(null);
      try {
        setReading(await api.email.message(inbox.id, id));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setOpening(null);
      }
    },
    [inbox.id],
  );

  // Opened from a customer's history: /admin/emails?inbox=…&message=…
  useEffect(() => {
    if (openId && !inbox.needsReconnect) void open(openId);
  }, [openId, inbox.needsReconnect, open]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setQ(search.trim());
  }

  if (inbox.needsReconnect) {
    return (
      <div className="card p-5 text-sm">
        {t("needsReconnect", { address: inbox.address })}{" "}
        {isAdmin && (
          <Link href="/admin/settings/emails" className="font-semibold text-brand-text hover:underline">
            {t("connectInboxes")}
          </Link>
        )}
      </div>
    );
  }

  return (
    <section className="card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">{inbox.address}</p>
        <form onSubmit={submitSearch} className="flex w-full gap-2 sm:w-auto" role="search">
          <label htmlFor="email-search" className="sr-only">
            {t("search")}
          </label>
          <Input id="email-search" type="search" placeholder={t("searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} className="sm:w-72" />
          <button type="submit" className="btn btn-outline btn-sm">
            <Icon name="search" className="h-4 w-4" />
            <span className="sr-only">{t("search")}</span>
          </button>
        </form>
      </div>
      {error && <ErrorNotice message={error} onRetry={() => void load()} />}
      {items === null ? (
        <LoadingRows rows={8} />
      ) : items.length === 0 ? (
        !error && <EmptyState icon="mail" title={q ? t("noResults") : t("emptyInbox")} />
      ) : (
        <>
          <ul className="-mx-2 flex flex-col">
            {items.map((item) => (
              <li key={item.id}>
                <EmailRow item={item} onOpen={() => void open(item.id)} busy={opening !== null} showInbox={false} />
              </li>
            ))}
          </ul>
          {nextPage && (
            <div className="mt-3 flex justify-center">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(nextPage)} disabled={loadingMore}>
                {loadingMore ? tc("working") : t("loadMore")}
              </button>
            </div>
          )}
        </>
      )}
      <EmailReader
        message={reading}
        onClose={() => setReading(null)}
        onReply={
          canSend
            ? (message) => {
                setReading(null);
                onReply(replyDraft(message));
              }
            : undefined
        }
      />
    </section>
  );
}
