"use client";

import { CartesianGrid, Scatter, ScatterChart, XAxis, YAxis } from "recharts";
import { useBrowserTimezone } from "@/shared/components/browser-time";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/shared/components/ui/chart";
import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";

const config = {
  glucoseMgDl: { label: "Glucose (mg/dL)", color: "var(--chart-1)" },
};

export function GlucoseTrend({
  readings,
}: {
  readings: { id: string; measuredAt: string; glucoseMgDl: number }[];
}) {
  const zone = useBrowserTimezone();
  const tick =
    zone &&
    patientDateTimeFormat(zone, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const time = zone && patientDateTimeFormat(zone);
  const data = readings.map(({ measuredAt, ...reading }) => ({
    ...reading,
    timestamp: Date.parse(measuredAt),
  }));
  const bounds = [
    data[0].timestamp,
    data.at(-1)?.timestamp ?? data[0].timestamp,
  ];
  const singleTime = bounds[0] === bounds[1];

  return (
    <ChartContainer config={config} className="aspect-auto h-64 w-full">
      <ScatterChart
        accessibilityLayer
        aria-label="Recent glucose readings in milligrams per deciliter"
        margin={{ right: 18, bottom: 12 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="timestamp"
          type="number"
          scale="time"
          domain={
            singleTime ? [bounds[0] - 60_000, bounds[0] + 60_000] : bounds
          }
          ticks={singleTime ? [bounds[0]] : undefined}
          tickFormatter={(value: number) => (tick ? tick.format(value) : "")}
          minTickGap={22}
          name="Measured"
        />
        <YAxis
          dataKey="glucoseMgDl"
          type="number"
          name="Glucose"
          unit=" mg/dL"
          width={78}
          domain={["auto", "auto"]}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              hideLabel
              formatter={(value, name) =>
                name === "Measured"
                  ? time
                    ? time.format(Number(value))
                    : ""
                  : `${value} mg/dL`
              }
            />
          }
        />
        <Scatter
          data={data}
          fill="var(--color-glucoseMgDl)"
          isAnimationActive={false}
        />
      </ScatterChart>
    </ChartContainer>
  );
}
