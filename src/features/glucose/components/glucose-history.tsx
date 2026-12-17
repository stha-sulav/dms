import { reportServerError } from "@/server/report-server-error";
import { TodayFilter } from "@/shared/components/today-filter";
import { todayInTimezone } from "@/shared/lib/patient-date-time";
import { readRecentGlucose } from "../server/glucose-repository";
import { GlucoseHistoryList } from "./glucose-history-list";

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

  return (
    <div className="space-y-4">
      <TodayFilter path="/patient/glucose" timezone={day?.timezone} />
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
