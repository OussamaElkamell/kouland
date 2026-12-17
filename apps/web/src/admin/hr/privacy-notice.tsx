"use client";

import { useTranslations } from "next-intl";
import type { MyAttendance } from "@kouland/contracts";
import { useSubmit } from "@/admin/hooks";
import { FormError, Modal } from "@/admin/ui";
import { api } from "@/lib/api";

/** The notice's paragraphs: the workspace's own text, or the CRM's, which says how long photos are kept. */
export function PrivacyText({ text, photoDays }: { text: string; photoDays: number }) {
  const t = useTranslations("privacyNotice");
  const body = text || [t("what"), t("why"), t("who"), photoDays ? t("keepDays", { days: photoDays }) : t("keep"), t("faces"), t("rights")].join("\n\n");
  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed">
      {body.split(/\n{2,}/).map((paragraph, i) => (
        <p key={i} className="whitespace-pre-line">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

/**
 * What the time clock records and who sees it. `onAccepted`: shown before the first clock-in, and again when the
 * text changes; without it the notice is only shown to read again.
 */
export function PrivacyNoticeDialog({ notice, onClose, onAccepted }: { notice: MyAttendance["notice"]; onClose: () => void; onAccepted?: (next: MyAttendance) => void }) {
  const t = useTranslations("privacyNotice");
  const tc = useTranslations("common");
  const form = useSubmit();
  async function accept() {
    const next = await form.submit(() => api.hr.acceptPrivacyNotice(notice.version));
    if (next) onAccepted?.(next);
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("title")}
      footer={
        onAccepted ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {tc("cancel")}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void accept()} disabled={form.pending}>
              {form.pending ? tc("working") : t("accept")}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {tc("close")}
          </button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={form.errorFor("kind") ?? form.formError} />
        {onAccepted && <p className="text-sm font-semibold">{t("intro")}</p>}
        <PrivacyText text={notice.text} photoDays={notice.photoDays} />
      </div>
    </Modal>
  );
}
