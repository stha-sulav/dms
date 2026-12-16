import type { glucoseContextEnum } from "@/db/schema/enums";

export const glucoseContextLabels = {
  FASTING: "Fasting",
  BEFORE_MEAL: "Before a meal",
  AFTER_MEAL: "After a meal",
  BEDTIME: "Bedtime",
  RANDOM: "Random",
} satisfies Record<(typeof glucoseContextEnum.enumValues)[number], string>;
