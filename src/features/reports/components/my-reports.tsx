import Link from "next/link";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { reportUuid } from "@/server/aws/report-read-storage";
import { Badge } from "@/shared/components/ui/badge";
import { Button, buttonVariants } from "@/shared/components/ui/button";
import { myReportsPath } from "../report-path";
import { getMyReportDownload, listMyReports } from "../server/patient-reports";
import { RefreshReportsButton } from "./refresh-reports-button";

const utc = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function UtcTime({ value }: { value: string }) {
  return <time dateTime={value}>{utc.format(new Date(value))} UTC</time>;
}

export async function MyReports({
  searchParams,
}: {
  searchParams: Promise<{
    after?: string | string[];
    report?: string | string[];
  }>;
}) {
  const { after, report } = await searchParams;
  const requestedId = reportUuid.safeParse(report).data;
  const result = await listMyReports(after);
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "forbidden" || result.status === "renewable")
    return <ProtectedAccessMessage access={result} />;
  if (result.status === "unavailable")
    return (
      <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
        <h2 className="text-dms-card-heading">Reports unavailable</h2>
        <p className="text-dms-secondary text-muted-foreground">
          We couldn't load your reports. Try again later.
        </p>
        <RefreshReportsButton retry />
      </section>
    );

  const { reports, next } = result;
  const requested = reports.find(({ id }) => id === requestedId);
  // The requested ID might be on another DynamoDB page.
  const requestedDownload =
    requestedId && !requested
      ? await getMyReportDownload(requestedId)
      : undefined;
  const canDownloadRequested =
    requested?.canDownload || requestedDownload?.status === "ready";
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-dms-card-heading">Glucose reports</h2>
        {reports.some(({ status }) => status === "Processing") && (
          <RefreshReportsButton />
        )}
      </div>
      {requestedId && (
        <div className="space-y-2 rounded-lg border p-3">
          <h3 className="text-dms-secondary font-semibold">Requested report</h3>
          {canDownloadRequested ? (
            <a
              className={buttonVariants({ variant: "outline" })}
              href={`/api/reports/${requestedId}/download`}
            >
              Download requested CSV
            </a>
          ) : (
            <p className="text-dms-secondary text-muted-foreground">
              {requested?.status === "Failed"
                ? "This report failed. Generate another report to try again."
                : "This report is unavailable to download. Refresh to check again."}
            </p>
          )}
          {!canDownloadRequested && requested?.status !== "Failed" && (
            <RefreshReportsButton />
          )}
        </div>
      )}
      {reports.length === 0 ? (
        <p className="text-dms-secondary text-muted-foreground">
          {after
            ? "No reports on this page."
            : "You have no glucose reports yet."}
        </p>
      ) : (
        <ul className="divide-y">
          {reports.map((report) => (
            <li
              key={report.id}
              className="flex flex-wrap items-start justify-between gap-3 py-4"
            >
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-dms-secondary font-semibold">
                    Seven-day glucose report
                  </h3>
                  <Badge
                    variant={
                      report.status === "Failed" ? "destructive" : "secondary"
                    }
                  >
                    {report.status}
                  </Badge>
                </div>
                <dl className="grid gap-x-3 gap-y-1 text-dms-secondary text-muted-foreground sm:grid-cols-[max-content_1fr]">
                  <dt className="font-medium">Reporting period</dt>
                  <dd>
                    <UtcTime value={report.rangeStart} /> to{" "}
                    <UtcTime value={report.rangeEnd} /> (exclusive)
                  </dd>
                  <dt className="font-medium">Created</dt>
                  <dd>
                    <UtcTime value={report.createdAt} />
                  </dd>
                  {report.generatedAt && (
                    <>
                      <dt className="font-medium">Generated</dt>
                      <dd>
                        <UtcTime value={report.generatedAt} />
                      </dd>
                    </>
                  )}
                  {report.rowCount !== undefined && (
                    <>
                      <dt className="font-medium">Readings</dt>
                      <dd>{report.rowCount}</dd>
                    </>
                  )}
                </dl>
              </div>
              {report.status === "Ready" && report.canDownload && (
                <a
                  className={buttonVariants({ variant: "outline" })}
                  href={`/api/reports/${report.id}/download`}
                >
                  Download CSV
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          nativeButton={false}
          render={<Link href="/patient/glucose" prefetch={false} />}
          variant="outline"
        >
          Go to Blood Glucose
        </Button>
        {after && (
          <Button
            nativeButton={false}
            render={
              <Link
                href={{
                  pathname: myReportsPath,
                  query: { report: requestedId },
                }}
                prefetch={false}
              />
            }
            variant="ghost"
          >
            First page
          </Button>
        )}
        {next && (
          <Button
            nativeButton={false}
            render={
              <Link
                href={{
                  pathname: myReportsPath,
                  query: { after: next, report: requestedId },
                }}
                prefetch={false}
              />
            }
            variant="ghost"
          >
            Next page
          </Button>
        )}
      </div>
    </section>
  );
}
