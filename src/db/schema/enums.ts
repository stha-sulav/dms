import { pgEnum } from "drizzle-orm/pg-core";
import { DIABETES_TYPES } from "@/shared/constants/diabetes-types";

export const diabetesTypeEnum = pgEnum("diabetes_type", DIABETES_TYPES);
export const assignmentStatusEnum = pgEnum("assignment_status", [
  "PENDING",
  "ACTIVE",
  "REVOKED",
]);
export const careScopeEnum = pgEnum("care_scope", ["MEDICAL", "NUTRITION"]);
export const glucoseContextEnum = pgEnum("glucose_context", [
  "FASTING",
  "BEFORE_MEAL",
  "AFTER_MEAL",
  "BEDTIME",
  "RANDOM",
]);
export const mealTypeEnum = pgEnum("meal_type", [
  "BREAKFAST",
  "LUNCH",
  "DINNER",
  "SNACK",
]);
export const exerciseIntensityEnum = pgEnum("exercise_intensity", [
  "LOW",
  "MODERATE",
  "HIGH",
]);
export const prescriptionStatusEnum = pgEnum("prescription_status", [
  "ACTIVE",
  "COMPLETED",
  "CANCELLED",
]);
export const medicationStatusEnum = pgEnum("medication_status", [
  "TAKEN",
  "MISSED",
  "SKIPPED",
]);
export const dietPlanStatusEnum = pgEnum("diet_plan_status", [
  "DRAFT",
  "ACTIVE",
  "COMPLETED",
  "CANCELLED",
]);
export const articleStatusEnum = pgEnum("article_status", [
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
]);
export const notificationTypeEnum = pgEnum("notification_type", [
  "GLUCOSE_ALERT",
  "MEDICATION_REMINDER",
  "DIET_PLAN_UPDATE",
  "MEDICAL_FEEDBACK",
  "SYSTEM",
]);
export const notificationStatusEnum = pgEnum("notification_status", [
  "PENDING",
  "SENT",
  "FAILED",
]);
