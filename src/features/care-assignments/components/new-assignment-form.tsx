"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState, useTransition } from "react";
import { FormActions } from "@/shared/components/form-actions";
import { FormField, FormSection } from "@/shared/components/form-layout";
import type {
  AccountOption,
  ProfessionalRole,
} from "../admin-assignment-types";
import { submitAssignmentCreation } from "../server/assignment-actions";
import { AssignmentAccountSelector } from "./assignment-account-selector";
import {
  AssignmentActionFeedback,
  type AssignmentFeedback,
} from "./assignment-action-feedback";
import {
  AssignmentLink,
  professionalLabels,
  selectStyle,
} from "./assignment-display";

function SelectionSummary({ value }: { value: AccountOption | null }) {
  return value ? (
    <>
      {value.name}{" "}
      <span className="text-muted-foreground">
        ({value.email ?? `profile ${value.profileCode}`})
      </span>
    </>
  ) : (
    "Select an account"
  );
}

export function NewAssignmentForm() {
  const router = useRouter();
  const [role, setRole] = useState<ProfessionalRole>("DOCTOR");
  const [patient, setPatient] = useState<AccountOption | null>(null);
  const [provider, setProvider] = useState<AccountOption | null>(null);
  const [feedback, setFeedback] = useState<AssignmentFeedback | null>(null);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const requiresReview =
    feedback?.status === "unconfirmed" ||
    feedback?.status === "connection-lost";
  const locked = pending || requiresReview || feedback?.status === "success";

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || running.current || !patient || !provider) return;
    running.current = true;
    startTransition(async () => {
      try {
        const result = await submitAssignmentCreation({
          patientReference: patient.reference,
          providerReference: provider.reference,
          providerRole: role,
        });
        setFeedback(result);
        if (result.status === "success" && "assignmentId" in result) {
          router.push(`/admin/assignments/${result.assignmentId}`);
        } else if (result.status === "invalid-selection") {
          setPatient(null);
          setProvider(null);
          setSelectionVersion((version) => version + 1);
        }
      } catch {
        setFeedback({ status: "connection-lost" });
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <div className="space-y-5">
      <FormSection title="Professional type">
        <FormField label="Professional role">
          {({ labelId: _, ...field }) => (
            <select
              {...field}
              className={selectStyle}
              value={role}
              disabled={locked}
              onChange={(event) => {
                const next = event.currentTarget.value;
                if (next === "DOCTOR" || next === "NUTRITIONIST") {
                  setRole(next);
                  setProvider(null);
                  setFeedback(null);
                }
              }}
            >
              <option value="DOCTOR">Doctor</option>
              <option value="NUTRITIONIST">Nutritionist</option>
            </select>
          )}
        </FormField>
      </FormSection>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <AssignmentAccountSelector
          key={`patient:${selectionVersion}`}
          accountRole="PATIENT"
          selection={patient}
          disabled={locked}
          onSelect={setPatient}
        />
        <AssignmentAccountSelector
          key={`${role}:${selectionVersion}`}
          accountRole={role}
          selection={provider}
          disabled={locked}
          onSelect={setProvider}
        />
      </div>
      <form className="space-y-4" onSubmit={create}>
        <FormSection title="Selected relationship">
          <dl className="grid gap-3 sm:grid-cols-2" aria-live="polite">
            <div>
              <dt className="text-dms-label">Patient</dt>
              <dd className="wrap-anywhere">
                <SelectionSummary value={patient} />
              </dd>
            </div>
            <div>
              <dt className="text-dms-label">{professionalLabels[role]}</dt>
              <dd className="wrap-anywhere">
                <SelectionSummary value={provider} />
              </dd>
            </div>
          </dl>
        </FormSection>
        <AssignmentActionFeedback
          result={feedback}
          successMessage="Pending assignment created."
        />
        <FormActions
          submitLabel="Create pending assignment"
          disabled={locked || !patient || !provider}
          isPending={pending}
          cancel={
            <AssignmentLink href="/admin/assignments">
              {requiresReview ? "Review assignments" : "Cancel"}
            </AssignmentLink>
          }
        />
      </form>
    </div>
  );
}
