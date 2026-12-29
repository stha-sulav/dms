import "server-only";

import { and, desc, eq, inArray, ne, type SQL, sql } from "drizzle-orm";
import { careAssignments } from "@/db/schema/care-assignments";
import { dietPlanItems } from "@/db/schema/diet-plan-items";
import { dietPlans } from "@/db/schema/diet-plans";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import {
  boundCareAssignmentScope,
  getActiveCareAssignmentBinding,
} from "@/features/authorization/server/patient-record-access";
import {
  activeProviderAssignmentConditions,
  assignmentTimestampUtc,
  lockMatchingParties,
} from "@/features/care-assignments/server/assignment-repository";
import { recordDietPlanPublication } from "@/features/notifications/server/diet-plan-publication";
import { calendarDateInZone } from "@/shared/lib/patient-date-time";
import type { DietPlanInput } from "../diet-plan-schema";

// Which saved statuses each requested status may be written over.
// Drafts are never cancelled, so a cancelled plan is always one the patient already saw.
const editableFrom = {
  DRAFT: ["DRAFT"],
  ACTIVE: ["DRAFT", "ACTIVE"],
  COMPLETED: ["ACTIVE"],
  CANCELLED: ["ACTIVE"],
} as const;

const PAGE_SIZE = 10;
const manageDietPlans = "diet-plans:manage-assigned";
const viewDietPlans = "diet-plans:view-own-applicable";
const planFields = {
  id: dietPlans.id,
  title: dietPlans.title,
  description: dietPlans.description,
  dailyCalorieTarget: dietPlans.dailyCalorieTarget,
  dailyCarbTargetG: dietPlans.dailyCarbTargetG,
  startDate: dietPlans.startDate,
  endDate: dietPlans.endDate,
  status: dietPlans.status,
  version: assignmentTimestampUtc(dietPlans.updatedAt).as("version"),
  author: users.fullName,
};
const itemFields = {
  id: dietPlanItems.id,
  dayNumber: dietPlanItems.dayNumber,
  mealType: dietPlanItems.mealType,
  foodName: dietPlanItems.foodName,
  portion: dietPlanItems.portion,
  calories: dietPlanItems.calories,
  carbohydratesG: dietPlanItems.carbohydratesG,
  proteinG: dietPlanItems.proteinG,
  fatG: dietPlanItems.fatG,
  instructions: dietPlanItems.instructions,
};

async function readPlans(scope: [SQL, ...SQL[]], page: number, today?: string) {
  const { db } = await import("@/db");
  const period = (
    today
      ? sql<0 | 1 | 2>`case
          when ${dietPlans.status} <> 'ACTIVE' or ${dietPlans.endDate} < ${today}::date then 2
          when ${dietPlans.startDate} > ${today}::date then 1
          else 0 end`
      : sql<null>`null::integer`
  ).as("period");
  // Page the parents before joining, so every selected plan has all its items.
  const plans = db
    .select({ ...planFields, period })
    .from(dietPlans)
    .innerJoin(users, eq(users.id, dietPlans.nutritionistId))
    .where(and(...scope))
    .orderBy(period, desc(dietPlans.startDate), desc(dietPlans.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE)
    .as("plans");
  const rows = await db
    .select({
      plan: {
        id: plans.id,
        title: plans.title,
        description: plans.description,
        dailyCalorieTarget: plans.dailyCalorieTarget,
        dailyCarbTargetG: plans.dailyCarbTargetG,
        startDate: plans.startDate,
        endDate: plans.endDate,
        status: plans.status,
        version: plans.version,
        author: plans.author,
        period: plans.period,
      },
      item: itemFields,
    })
    .from(plans)
    .leftJoin(dietPlanItems, eq(dietPlanItems.dietPlanId, plans.id))
    .orderBy(
      plans.period,
      desc(plans.startDate),
      desc(plans.id),
      dietPlanItems.dayNumber,
      dietPlanItems.mealType,
      dietPlanItems.createdAt,
      dietPlanItems.id,
    );

  const grouped = new Map<
    (typeof rows)[number]["plan"]["id"],
    (typeof rows)[number]["plan"] & {
      items: NonNullable<(typeof rows)[number]["item"]>[];
    }
  >();
  for (const { plan, item } of rows) {
    const existing = grouped.get(plan.id);
    if (existing) {
      if (item) existing.items.push(item);
    } else {
      grouped.set(plan.id, { ...plan, items: item ? [item] : [] });
    }
  }
  return {
    rows: [...grouped.values()].slice(0, PAGE_SIZE),
    hasNext: grouped.size > PAGE_SIZE,
  };
}

export type DietPlanDetails = Awaited<
  ReturnType<typeof readPlans>
>["rows"][number];

export async function readPatientDietPlans(page: number) {
  const access = await getPermissionAccess(viewDietPlans);
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const ownProfile = db
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, access.user.id));
  return {
    status: "ready",
    ...(await readPlans(
      [inArray(dietPlans.patientId, ownProfile), ne(dietPlans.status, "DRAFT")],
      page,
      calendarDateInZone(access.user.timezone),
    )),
  } as const;
}

export async function readAssignedPatientDietPlans(
  patientId: string,
  page: number,
) {
  const binding = await getActiveCareAssignmentBinding(
    patientId,
    manageDietPlans,
  );
  const { db } = await import("@/db");
  const [patient] = await db
    .select({ name: users.fullName })
    .from(patientProfiles)
    .innerJoin(users, eq(users.id, patientProfiles.userId))
    .where(boundCareAssignmentScope(binding, patientProfiles.id));
  if (!patient) return { status: "forbidden" } as const;

  return {
    status: "ready",
    patient,
    ...(await readPlans(
      [
        boundCareAssignmentScope(binding, dietPlans.patientId),
        eq(dietPlans.nutritionistId, binding.provider.userId),
      ],
      page,
    )),
  } as const;
}

class UnavailableItem extends Error {}

export async function writeDietPlan(input: DietPlanInput) {
  const binding = await getActiveCareAssignmentBinding(
    input.patientId,
    manageDietPlans,
  );
  const { db } = await import("@/db");

  try {
    return await db.transaction(async (tx) => {
      if (!(await lockMatchingParties(tx, binding)))
        return "unavailable-record";

      // Revocation updates this row. Keep the lock until all plan and item writes finish.
      const [assignment] = await tx
        .select({ id: careAssignments.id })
        .from(careAssignments)
        .where(
          and(
            ...activeProviderAssignmentConditions(
              binding.provider.userId,
              binding.careScope,
            ),
            boundCareAssignmentScope(binding, careAssignments.patientId),
          ),
        )
        .for("share");
      if (!assignment) return "unavailable-record";

      const values = { ...input.details, status: input.status };
      if (input.operation === "create") {
        const [plan] = await tx
          .insert(dietPlans)
          .values({
            ...values,
            patientId: binding.patientProfileId,
            nutritionistId: binding.provider.userId,
          })
          .returning({ id: dietPlans.id });
        if (!plan) throw new Error("Missing diet plan insert result");
        if (input.items.length)
          await tx
            .insert(dietPlanItems)
            .values(
              input.items.map((item) => ({ ...item, dietPlanId: plan.id })),
            );
        return "saved";
      }

      const editScope = and(
        eq(dietPlans.id, input.planId),
        eq(dietPlans.nutritionistId, binding.provider.userId),
        boundCareAssignmentScope(binding, dietPlans.patientId),
        inArray(dietPlans.status, editableFrom[input.status]),
        sql`${dietPlans.updatedAt} = ${input.version}::timestamptz`,
      );
      let isPublication = false;
      if (input.status === "ACTIVE") {
        const [previous] = await tx
          .select({ status: dietPlans.status })
          .from(dietPlans)
          .where(editScope)
          .for("update");
        if (!previous) return "unavailable-record";
        isPublication = previous.status === "DRAFT";
      }

      const [plan] = await tx
        .update(dietPlans)
        .set(values)
        .where(editScope)
        .returning({ id: dietPlans.id });
      if (!plan) return "unavailable-record";

      const additions = [];
      for (const { itemId, ...item } of input.items) {
        if (!itemId) {
          additions.push({ ...item, dietPlanId: plan.id });
          continue;
        }
        const [updated] = await tx
          .update(dietPlanItems)
          .set(item)
          .where(
            and(
              eq(dietPlanItems.id, itemId),
              eq(dietPlanItems.dietPlanId, plan.id),
            ),
          )
          .returning({ id: dietPlanItems.id });
        if (!updated) throw new UnavailableItem();
      }
      if (additions.length) await tx.insert(dietPlanItems).values(additions);
      if (isPublication)
        await recordDietPlanPublication(tx, plan.id, binding.patient.userId);
      return "saved";
    });
  } catch (error) {
    if (error instanceof UnavailableItem) return "unavailable-record";
    throw error;
  }
}
