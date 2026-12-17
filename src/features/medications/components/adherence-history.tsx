import Link from "next/link";
import { reportServerError } from "@/server/report-server-error";
import { BrowserTime } from "@/shared/components/browser-time";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { TodayFilter } from "@/shared/components/today-filter";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { todayInTimezone } from "@/shared/lib/patient-date-time";
import { adherenceOutcomes } from "../adherence-schema";
import { readAdherenceHistory } from "../server/adherence-repository";

export async function AdherenceHistory({
  page,
  href,
  prescriptionPage,
  path,
  today,
}: {
  page: number;
  href: (page: number, timezone?: string) => string;
  prescriptionPage?: number;
  path?: string;
  today?: string | string[];
}) {
  const day = todayInTimezone(today);
  const history = await readAdherenceHistory(page, day?.range).catch(
    (error) => {
      reportServerError("Load medication adherence failed", error);
      return { status: "unavailable" } as const;
    },
  );
  return (
    <section
      id="adherence-history"
      className="space-y-3"
      aria-labelledby="adherence-heading"
    >
      <h2 id="adherence-heading" className="text-dms-card-heading">
        Adherence history
      </h2>
      {path && (
        <TodayFilter
          path={path}
          timezone={day?.timezone}
          page={prescriptionPage}
          section="adherence-history"
          recentLabel="All doses"
        />
      )}
      {day && (
        <p className="text-sm text-muted-foreground">
          Filtered by scheduled dose time.
        </p>
      )}
      {history.status !== "ready" ? (
        <ErrorState
          title="Adherence history unavailable"
          description="Reload this page to try again."
        />
      ) : (
        <>
          {!history.rows.length && (
            <EmptyState
              title={
                page === 1
                  ? day
                    ? "No doses scheduled today have been logged"
                    : "No doses logged yet"
                  : "No entries on this page"
              }
              description={
                page === 1
                  ? "Use Log a dose on a current prescription to add an entry."
                  : "Use Newer entries to return to your recorded doses."
              }
            />
          )}
          {history.rows.map((entry) => (
            <article
              key={entry.id}
              className="space-y-3 rounded-xl border bg-card p-4 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="wrap-anywhere text-dms-card-heading">
                  {entry.medicationName}
                </h3>
                <Badge variant="outline">
                  {adherenceOutcomes[entry.status]}
                </Badge>
              </div>
              <p className="wrap-anywhere text-sm">
                {entry.dosage} · {entry.frequency}
              </p>
              <p className="wrap-anywhere text-sm text-muted-foreground">
                Prescribed by {entry.prescriber} · Start date {entry.startDate}
              </p>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Scheduled dose</dt>
                  <dd>
                    <BrowserTime instant={entry.scheduledAt.toISOString()} />
                  </dd>
                </div>
                {entry.takenAt && (
                  <div>
                    <dt className="text-muted-foreground">Time taken</dt>
                    <dd>
                      <BrowserTime instant={entry.takenAt.toISOString()} />
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-muted-foreground">Entry recorded</dt>
                  <dd>
                    <BrowserTime instant={entry.createdAt.toISOString()} />
                  </dd>
                </div>
              </dl>
              {entry.notes && (
                <p className="wrap-anywhere whitespace-pre-wrap text-sm">
                  {entry.notes}
                </p>
              )}
            </article>
          ))}
          {(page > 1 || history.hasNext) && (
            <nav
              aria-label="Adherence history pages"
              className="flex flex-wrap items-center gap-3"
            >
              {page > 1 && (
                <Button
                  render={
                    <Link
                      href={href(page - 1, day?.timezone)}
                      prefetch={false}
                    />
                  }
                  nativeButton={false}
                  variant="outline"
                >
                  Newer entries
                </Button>
              )}
              <span className="text-sm">Page {page}</span>
              {history.hasNext && page < 999999 && (
                <Button
                  render={
                    <Link
                      href={href(page + 1, day?.timezone)}
                      prefetch={false}
                    />
                  }
                  nativeButton={false}
                  variant="outline"
                >
                  Older entries
                </Button>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
