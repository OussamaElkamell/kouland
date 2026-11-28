"use client";

import { useTranslations } from "next-intl";
import { EmployeeForm } from "@/admin/hr/hr-ui";
import { useCan } from "@/admin/session";
import { ErrorNotice, PageHeader } from "@/admin/ui";

export default function NewEmployeePage() {
  const t = useTranslations("hr");
  const { can } = useCan();
  if (!can("HR", "EDIT")) return <ErrorNotice message={t("noAccess")} />;
  return (
    <>
      <PageHeader title={t("addEmployee")} back={{ href: "/admin/hr", label: t("title") }} />
      <EmployeeForm />
    </>
  );
}
