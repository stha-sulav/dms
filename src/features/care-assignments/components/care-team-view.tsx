"use client";

import { UserRound } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormField } from "@/shared/components/form-layout";
import { CardLoading, LoadingState } from "@/shared/components/loading-state";
import { Avatar, AvatarFallback } from "@/shared/components/ui/avatar";
import { Button } from "@/shared/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/shared/components/ui/pagination";
import type { ProfessionalRole } from "../assignment-types";
import type {
  CareTeamMember,
  CareTeamPage,
  CareTeamScope,
} from "../care-team-types";
import { loadMyCareTeam } from "../server/care-team-actions";
import {
  AssignmentDate,
  professionalLabels,
  RelationshipStatus,
  scopeLabel,
  selectStyle,
} from "./assignment-display";

export function CareTeamLoading() {
  return (
    <LoadingState label="Loading your care team…">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CardLoading />
        <CardLoading />
      </div>
    </LoadingState>
  );
}

function ProfessionalGroup({
  title,
  memberRole,
  rows,
}: {
  title: string;
  memberRole: ProfessionalRole;
  rows: CareTeamMember[];
}) {
  const id = `care-team-${memberRole.toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <h2 id={id} className="text-dms-h2 tracking-tight">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="text-dms-secondary text-muted-foreground">
          No available {title.toLowerCase()} on this page.
        </p>
      ) : (
        <ul className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((member) => (
            <li
              key={member.id}
              className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-5"
            >
              <div className="flex min-w-0 items-start gap-3">
                <Avatar size="lg" aria-hidden="true">
                  <AvatarFallback className="bg-primary-soft text-primary-soft-foreground">
                    <UserRound className="size-5" />
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-dms-card-heading wrap-anywhere">
                    {member.name}
                  </h3>
                  <p className="text-dms-secondary text-muted-foreground">
                    {professionalLabels[member.role]}
                  </p>
                </div>
              </div>
              <dl className="grid gap-3 text-sm">
                <div>
                  <dt className="text-dms-label">Care scope</dt>
                  <dd>{scopeLabel(member.careScope)}</dd>
                </div>
                <div>
                  <dt className="text-dms-label">Assigned (UTC)</dt>
                  <dd>
                    <AssignmentDate value={member.assignedAt} />
                  </dd>
                </div>
                <div>
                  <dt className="text-dms-label">Relationship</dt>
                  <dd>
                    <RelationshipStatus status="ACTIVE" />
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CareTeamResults({
  rows,
  scope,
  hasMorePages,
}: {
  rows: CareTeamMember[];
  scope: CareTeamScope;
  hasMorePages: boolean;
}) {
  if (rows.length === 0)
    return (
      <EmptyState
        title={
          hasMorePages || scope !== "ALL"
            ? "No available professionals in this view"
            : "No healthcare professionals are currently assigned to your available care team."
        }
        description={
          hasMorePages
            ? "Use the page controls to check the rest of your care team."
            : "Care assignments are managed by your administrator."
        }
      />
    );
  return (
    <div className="space-y-6">
      {scope !== "NUTRITION" && (
        <ProfessionalGroup
          title="Doctors"
          memberRole="DOCTOR"
          rows={rows.filter(({ role }) => role === "DOCTOR")}
        />
      )}
      {scope !== "MEDICAL" && (
        <ProfessionalGroup
          title="Nutritionists"
          memberRole="NUTRITIONIST"
          rows={rows.filter(({ role }) => role === "NUTRITIONIST")}
        />
      )}
    </div>
  );
}

export function CareTeamView({ initial }: { initial: CareTeamPage }) {
  const [page, setPage] = useState(initial);
  const [request, setRequest] = useState<{
    scope: CareTeamScope;
    trail: string[];
  }>({ scope: "ALL", trail: [] });
  const [pending, startTransition] = useTransition();
  const running = useRef(false);

  function load(scope: CareTeamScope, trail: string[]) {
    if (running.current) return;
    running.current = true;
    setRequest({ scope, trail });
    startTransition(async () => {
      try {
        setPage(await loadMyCareTeam({ scope }, trail.at(-1)));
      } catch {
        setPage({ status: "unavailable" });
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="w-full sm:w-64">
        <FormField label="Professional category">
          {({ labelId: _, ...field }) => (
            <select
              {...field}
              className={selectStyle}
              value={request.scope}
              disabled={pending}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (
                  value === "ALL" ||
                  value === "MEDICAL" ||
                  value === "NUTRITION"
                )
                  load(value, []);
              }}
            >
              <option value="ALL">All professionals</option>
              <option value="MEDICAL">Doctors</option>
              <option value="NUTRITION">Nutritionists</option>
            </select>
          )}
        </FormField>
      </div>
      {pending ? (
        <CareTeamLoading />
      ) : page.status === "ready" ? (
        <>
          <CareTeamResults
            rows={page.rows}
            scope={request.scope}
            hasMorePages={Boolean(page.next || request.trail.length)}
          />
          {(request.trail.length > 0 || page.next) && (
            <Pagination aria-label="Care team pages">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    size="action"
                    variant="outline"
                    disabled={!request.trail.length}
                    onClick={() =>
                      load(request.scope, request.trail.slice(0, -1))
                    }
                  >
                    Previous
                  </Button>
                </PaginationItem>
                <PaginationItem>
                  <Button
                    type="button"
                    size="action"
                    variant="outline"
                    disabled={!page.next}
                    onClick={() => {
                      if (page.next)
                        load(request.scope, [...request.trail, page.next]);
                    }}
                  >
                    Next
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </>
      ) : page.status === "forbidden" || page.status === "renewable" ? (
        <ProtectedAccessMessage access={{ status: page.status }} />
      ) : page.status === "profile-missing" ? (
        <EmptyState
          title="Patient profile unavailable"
          description="Contact your administrator for help accessing your care team."
        />
      ) : (
        <ErrorState
          title="Care team unavailable"
          description={
            page.status === "invalid-cursor"
              ? "The page link expired or no longer matches. Restart from the first page."
              : page.status === "unauthenticated"
                ? "Sign in again to continue."
                : page.status === "invalid-input"
                  ? "Choose a professional category and try again."
                  : "Care assignments or professional eligibility could not be verified. Try again."
          }
          retry={
            page.status === "unavailable"
              ? () => load(request.scope, request.trail)
              : page.status === "invalid-cursor"
                ? () => load(request.scope, [])
                : undefined
          }
        />
      )}
    </div>
  );
}
