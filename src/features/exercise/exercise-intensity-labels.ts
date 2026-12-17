import type { exerciseIntensityEnum } from "@/db/schema/enums";

export const exerciseIntensityLabels = {
  LOW: "Low",
  MODERATE: "Moderate",
  HIGH: "High",
} satisfies Record<(typeof exerciseIntensityEnum.enumValues)[number], string>;
