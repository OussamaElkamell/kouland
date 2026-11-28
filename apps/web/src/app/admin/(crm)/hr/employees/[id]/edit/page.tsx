"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { EmployeeForm } from "@/admin/hr/hr-ui";
import { useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { ErrorNotice, LoadingRows, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

export default function EditEmployeePage() {
  const t = useTranslations("hr");
  const { id } = useParams<{ id: string }>();
  const { can } = useCan();
  const employee = useLoad(() => api.hr.employee(id), [id]);
  if (!can("HR", "EDIT")) return <ErrorNotice message={t("noAccess")} />;
  if (employee.error) return <ErrorNotice message={employee.error.message} onRetry={employee.reload} />;
  if (!employee.data) return <LoadingRows rows={8} />;
  return (
    <>
      <PageHeader title={t("editEmployee", { name: employee.data.name })} back={{ href: `/admin/hr/employees/${id}`, label: employee.data.name }} />
      <EmployeeForm employee={employee.data} />
    </>
  );
}
