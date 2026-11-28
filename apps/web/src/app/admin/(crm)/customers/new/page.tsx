"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CustomerForm } from "@/admin/customers/customer-form";
import { EMPTY_CUSTOMER } from "@/admin/customers/customer-fields";
import { LoadingRows, PageHeader } from "@/admin/ui";

export default function NewCustomerPage() {
  const t = useTranslations("customers");
  return (
    <>
      <PageHeader title={t("add")} back={{ href: "/admin/customers", label: t("title") }} />
      <Suspense fallback={<LoadingRows rows={6} />}>
        <PrefilledForm />
      </Suspense>
    </>
  );
}

/** "Add as customer" on an email opens this with the sender's address and name. */
function PrefilledForm() {
  const params = useSearchParams();
  const email = params.get("email") ?? "";
  const [firstName = "", ...rest] = (params.get("name") ?? "").trim().split(/\s+/);
  return <CustomerForm initial={{ ...EMPTY_CUSTOMER, email, firstName, lastName: rest.join(" ") }} />;
}
