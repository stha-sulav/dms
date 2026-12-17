"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { FormActions } from "@/shared/components/form-actions";
import { FormSection } from "@/shared/components/form-layout";
import { RouteButton } from "@/shared/components/route-button";
import { Button } from "@/shared/components/ui/button";
import {
  PATIENT_PROFILE_FIELDS,
  type PatientProfileChanges,
  type PatientProfileErrors,
  type PatientProfileField,
  patientProfileSchemas,
} from "../schemas/patient-profile-schema";
import {
  submitPatientOnboarding,
  submitPatientProfile,
} from "../server/patient-profile-actions";
import type { HealthProfile } from "../server/patient-profile-repository";
import { HealthProfileDetails } from "./health-profile-details";
import {
  BirthField,
  ContactNumberField,
  DiabetesFields,
  profileDraft,
} from "./health-profile-fields";

type ProfileFormProps = {
  today: string;
  personalInAccount?: boolean;
} & (
  | {
      mode: "onboarding";
      profile?: HealthProfile;
      suggestedBirthDate?: string;
      fullName: string;
    }
  | { mode: "edit"; profile: HealthProfile }
);

export function PatientProfileForm(props: ProfileFormProps) {
  const isOnboarding = props.mode === "onboarding";
  const [baseline, setBaseline] = useState(() =>
    profileDraft(
      props.profile,
      isOnboarding,
      props.mode === "onboarding" ? props.suggestedBirthDate : undefined,
    ),
  );
  const [draft, setDraft] = useState(baseline);
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState<PatientProfileErrors>();
  const [feedback, setFeedback] = useState<"saved" | "error">();
  const [state, dispatch, isPending] = useActionState(
    isOnboarding ? submitPatientOnboarding : submitPatientProfile,
    { status: "idle" },
  );
  const stepLabel = useRef<HTMLParagraphElement>(null);
  const previousStep = useRef(step);

  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      stepLabel.current?.focus();
    }
  }, [step]);

  useEffect(() => {
    if (state.status === "saved") {
      const saved = profileDraft(state.profile, false);
      setBaseline(saved);
      setDraft(saved);
      setErrors(undefined);
      setFeedback("saved");
    } else if (state.status === "error") {
      setFeedback("error");
      setErrors(state.fieldErrors);
      if (
        isOnboarding &&
        state.fieldErrors &&
        Object.keys(state.fieldErrors).length
      )
        setStep(
          state.fieldErrors.dateOfBirth || state.fieldErrors.contactNumber
            ? 1
            : 2,
        );
    }
  }, [isOnboarding, state]);

  function change(field: PatientProfileField, value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => previous && { ...previous, [field]: undefined });
    setFeedback(undefined);
  }

  function goTo(next: number) {
    setErrors(undefined);
    setFeedback(undefined);
    setStep(next);
  }

  function submit() {
    if (isPending) return;
    setFeedback(undefined);
    const schemas = patientProfileSchemas(props.today);

    const { dateOfBirth, contactNumber, ...clinicalDraft } = draft;
    const fullValidation = props.personalInAccount
      ? schemas.clinical.safeParse(clinicalDraft)
      : schemas.onboarding.safeParse(draft);
    if (isOnboarding) {
      if (props.personalInAccount && step === 1) {
        goTo(2);
        return;
      }
      const validation =
        step === 1
          ? schemas.personal.safeParse({ dateOfBirth, contactNumber })
          : fullValidation;
      if (!validation.success) {
        const fieldErrors = z.flattenError<PatientProfileChanges>(
          validation.error,
        ).fieldErrors;
        setErrors(fieldErrors);
        if (step === 3)
          setStep(fieldErrors.dateOfBirth || fieldErrors.contactNumber ? 1 : 2);
        return;
      }
      if (step < 3) {
        goTo(step + 1);
        return;
      }
      dispatch(props.personalInAccount ? clinicalDraft : draft);
      return;
    }

    const validation = fullValidation;
    if (!validation.success) {
      setErrors(z.flattenError(validation.error).fieldErrors);
      return;
    }
    dispatch(
      Object.fromEntries(
        changedFields
          .filter(
            (field) =>
              !props.personalInAccount ||
              (field !== "dateOfBirth" && field !== "contactNumber"),
          )
          .map((field) => [field, draft[field]]),
      ),
    );
  }

  const fields = {
    draft,
    errors,
    disabled: isPending,
    today: props.today,
    change,
  };
  const changedFields = PATIENT_PROFILE_FIELDS.filter(
    (field) => draft[field] !== baseline[field],
  );
  const hasChanges = changedFields.length > 0;
  const review = isOnboarding && step === 3;
  const { dateOfBirth, contactNumber, ...clinicalDraft } = draft;
  const reviewedDraft = review
    ? props.personalInAccount
      ? patientProfileSchemas(props.today).clinical.safeParse(clinicalDraft)
      : patientProfileSchemas(props.today).onboarding.safeParse(draft)
    : undefined;

  return (
    <form action={submit} className="mt-6 space-y-5" noValidate>
      {isOnboarding && (
        <p
          className="w-fit rounded-md text-dms-label text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          ref={stepLabel}
          tabIndex={-1}
        >
          Step {step} of 3
        </p>
      )}
      {(!isOnboarding || step === 1) && (
        <FormSection title="Personal information">
          {props.mode === "onboarding" && (
            <div className="space-y-3">
              <dl className="grid gap-3 text-dms-secondary sm:grid-cols-2">
                <div>
                  <dt className="font-medium">Name</dt>
                  <dd className="wrap-anywhere text-muted-foreground">
                    {props.fullName}
                  </dd>
                </div>
              </dl>
              {!props.personalInAccount && (
                <RouteButton href="/account">Edit name in Account</RouteButton>
              )}
            </div>
          )}
          {props.personalInAccount ? (
            <RouteButton href="/account">
              Manage personal profile in Account
            </RouteButton>
          ) : (
            <>
              <BirthField {...fields} />
              <ContactNumberField {...fields} />
            </>
          )}
        </FormSection>
      )}
      {(!isOnboarding || step === 2) && <DiabetesFields {...fields} />}
      {review && reviewedDraft?.success && (
        <FormSection title="Review your health information">
          <HealthProfileDetails
            complete
            profile={
              props.personalInAccount
                ? {
                    ...reviewedDraft.data,
                    dateOfBirth,
                    contactNumber,
                  }
                : reviewedDraft.data
            }
          />
        </FormSection>
      )}
      {feedback === "error" && state.status === "error" && (
        <p className="text-dms-secondary text-destructive" role="alert">
          {state.message}
        </p>
      )}
      {feedback === "saved" && (
        <output className="block text-dms-secondary text-primary">
          Health profile saved.
        </output>
      )}
      <FormActions
        cancel={
          <>
            {isOnboarding && step > 1 && (
              <Button
                size="action"
                disabled={isPending}
                onClick={() => goTo(step - 1)}
                type="button"
                variant="outline"
              >
                Back
              </Button>
            )}
            {isOnboarding && !isPending && (
              <RouteButton href="/patient/dashboard">
                Complete later
              </RouteButton>
            )}
            {!isOnboarding && (
              <Button
                size="action"
                disabled={isPending || !hasChanges}
                onClick={() => {
                  setDraft(baseline);
                  setErrors(undefined);
                  setFeedback(undefined);
                }}
                type="button"
                variant="outline"
              >
                Reset changes
              </Button>
            )}
          </>
        }
        disabled={!isOnboarding && !hasChanges}
        isPending={isPending}
        pendingLabel="Saving health profile…"
        submitLabel={
          isOnboarding
            ? review
              ? "Complete health profile"
              : "Continue"
            : "Save changes"
        }
      />
    </form>
  );
}
