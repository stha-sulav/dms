import type { ReactNode } from "react";
import { mealTypeLabels, nutrients } from "@/features/meals/meal-fields";
import { BrowserTime } from "@/shared/components/browser-time";
import { Badge } from "@/shared/components/ui/badge";
import type { DietPlanDetails } from "../server/diet-plan-repository";

const statuses = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};
const periods = ["Current today", "Upcoming", "Past"] as const;

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

export function DietPlanSummary({ plan }: { plan: DietPlanDetails }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="wrap-anywhere text-dms-card-heading">{plan.title}</h3>
        {(plan.period === null || plan.status !== "ACTIVE") && (
          <Badge variant="outline">{statuses[plan.status]}</Badge>
        )}
        {plan.period !== null && (
          <Badge variant="secondary">{periods[plan.period]}</Badge>
        )}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <Detail label="Nutritionist">{plan.author}</Detail>
        <Detail label="Last updated">
          <BrowserTime instant={plan.version} />
        </Detail>
        <Detail label="Start date">
          <time dateTime={plan.startDate}>{plan.startDate}</time>
        </Detail>
        <Detail label="End date">
          {plan.endDate ? (
            <time dateTime={plan.endDate}>{plan.endDate}</time>
          ) : (
            "No end date"
          )}
        </Detail>
        {plan.dailyCalorieTarget !== null && (
          <Detail label="Daily calorie target">
            {plan.dailyCalorieTarget} kcal
          </Detail>
        )}
        {plan.dailyCarbTargetG !== null && (
          <Detail label="Daily carbohydrate target">
            {plan.dailyCarbTargetG} g
          </Detail>
        )}
      </dl>
      {plan.description && (
        <div className="space-y-1">
          <h4 className="text-dms-label">Plan guidance</h4>
          <p className="wrap-anywhere whitespace-pre-wrap text-sm">
            {plan.description}
          </p>
        </div>
      )}
      <div className="space-y-2">
        <h4 className="text-dms-label">Planned meals</h4>
        {!plan.items.length && (
          <p className="text-sm text-muted-foreground">
            No meal items have been added.
          </p>
        )}
        <ul className="space-y-2">
          {plan.items.map((item) => (
            <li
              key={item.id}
              className="space-y-1 rounded-lg border p-3 text-sm"
            >
              <p className="text-muted-foreground">
                Day {item.dayNumber} · {mealTypeLabels[item.mealType]}
              </p>
              <p className="wrap-anywhere font-medium">{item.foodName}</p>
              {item.portion && (
                <p className="wrap-anywhere">Portion: {item.portion}</p>
              )}
              <dl className="flex flex-wrap gap-x-4 gap-y-1">
                {nutrients.map(({ key, label, unit }) =>
                  item[key] === null ? null : (
                    <Detail key={key} label={label}>
                      {item[key]} {unit}
                    </Detail>
                  ),
                )}
              </dl>
              {item.instructions && (
                <p className="wrap-anywhere whitespace-pre-wrap">
                  {item.instructions}
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
