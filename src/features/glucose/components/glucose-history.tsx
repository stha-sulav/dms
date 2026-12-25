import { reportServerError } from "@/server/report-server-error";
import { TodayFilter } from "@/shared/components/today-filter";
import { todayInTimezone } from "@/shared/lib/patient-date-time";
import { submitGlucoseReport } from "../server/glucose-report";
import { readRecentGlucose } from "../server/glucose-repository";
import { GlucoseHistoryList } from "./glucose-history-list";
import { GlucoseReportButton } from "./glucose-report-button";

export async function GlucoseHistory({
  userId,
  today,
}: {
  userId: string;
  today?: string | string[];
}) {
  const day = todayInTimezone(today);
  const readings = await readRecentGlucose(userId, day?.range).catch(
    (error) => {
      reportServerError("Read glucose reading history failed", error);
      return null;
    },
  );

  const reportDay = new Date().toISOString().slice(0, 10);
  async function generateReport() {
    "use server";

    return submitGlucoseReport(userId, reportDay);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <TodayFilter path="/patient/glucose" timezone={day?.timezone} />
        <GlucoseReportButton generateReportAction={generateReport} />
      </div>
      <GlucoseHistoryList
        isToday={Boolean(day)}
        readings={
          readings?.map(({ measuredAt, ...reading }) => ({
            ...reading,
            measuredAt: measuredAt.toISOString(),
          })) ?? null
        }
      />
    </div>
  );
}
