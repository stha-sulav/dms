import type { Metadata } from "next";
import { Suspense } from "react";
import { NotificationInbox } from "@/features/notifications/components/notification-inbox";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Notifications | Diabetes Management System",
};

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  return (
    <>
      <PageHeader hideTitle title="Notifications" />
      <Suspense fallback={<FormLoading label="Loading notifications…" />}>
        <NotificationInbox searchParams={searchParams} />
      </Suspense>
    </>
  );
}
