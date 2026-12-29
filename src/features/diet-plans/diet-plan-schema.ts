import { z } from "zod";
import { mealTypeEnum } from "@/db/schema/enums";

const calendarDate = z.iso
  .date("Enter a valid calendar date.")
  .refine(
    (date) => !date.startsWith("0000"),
    "Enter a date in year 0001 or later.",
  );
const optionalText = z
  .string()
  .trim()
  .transform((value) => value || null);

function nutrient(label: string, positive = false) {
  return z
    .string()
    .trim()
    .refine(
      (value) =>
        !value ||
        (/^\d{1,6}(?:\.\d{1,2})?$/.test(value) &&
          (!positive || Number(value) > 0)),
      `Enter ${label} ${positive ? "greater than zero" : "of zero or more"} with up to six whole digits and two decimal places.`,
    )
    .transform((value) => value || null);
}

const detailsSchema = z
  .strictObject({
    title: z.string().trim().min(1, "Enter the plan title.").max(200),
    description: optionalText,
    dailyCalorieTarget: nutrient("a daily calorie target", true),
    dailyCarbTargetG: nutrient("a daily carbohydrate target"),
    startDate: calendarDate,
    endDate: z.union([calendarDate, z.literal("")]),
  })
  .refine(({ endDate, startDate }) => !endDate || endDate >= startDate, {
    path: ["endDate"],
    message: "The end date must be on or after the start date.",
  })
  .transform(({ endDate, ...details }) => ({
    ...details,
    endDate: endDate || null,
  }));

const itemSchema = z.strictObject({
  dayNumber: z
    .string()
    .refine(
      (value) =>
        /^\d{1,10}$/.test(value) &&
        Number(value) >= 1 &&
        Number(value) <= 2147483647,
      "Enter a positive whole number for the meal day.",
    )
    .transform(Number),
  mealType: z.enum(mealTypeEnum.enumValues),
  foodName: z.string().trim().min(1, "Enter the food name.").max(255),
  portion: z
    .string()
    .trim()
    .max(100)
    .transform((value) => value || null),
  calories: nutrient("calories"),
  carbohydratesG: nutrient("carbohydrates"),
  proteinG: nutrient("protein"),
  fatG: nutrient("fat"),
  instructions: optionalText,
});

const common = {
  patientId: z.uuid(),
  details: detailsSchema,
};

export const saveDietPlanSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...common,
    status: z.enum(["DRAFT", "ACTIVE"]),
    operation: z.literal("create"),
    items: z.array(itemSchema),
  }),
  z.strictObject({
    ...common,
    // An active plan can be finished as completed or cancelled; both end editing.
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED", "CANCELLED"]),
    operation: z.literal("edit"),
    planId: z.uuid(),
    version: z.iso.datetime(),
    items: z
      .array(itemSchema.extend({ itemId: z.uuid().optional() }))
      .refine((items) => {
        const ids = items.flatMap(({ itemId }) =>
          itemId ? [itemId.toLowerCase()] : [],
        );
        return new Set(ids).size === ids.length;
      }, "Each saved meal item can appear only once."),
  }),
]);

export type DietPlanInput = z.output<typeof saveDietPlanSchema>;
export type DietPlanFormValues = Pick<
  Extract<z.input<typeof saveDietPlanSchema>, { operation: "edit" }>,
  "details" | "items" | "status"
>;
