"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { FormActions } from "@/shared/components/form-actions";
import { FormField } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { getBrowserTimezone } from "@/shared/lib/patient-date-time";
import type { ProfileInput } from "../schemas/profile-schema";
import type { ProfileState } from "../server/profile-actions";

type ProfileFormProps = {
  profile: ProfileInput & {
    timezone: string;
    dateOfBirth?: string;
    managedByCognito?: boolean;
  };
  saveAction: (
    state: ProfileState,
    formData: FormData,
  ) => Promise<ProfileState>;
};

export function ProfileForm({ profile, saveAction }: ProfileFormProps) {
  const [mode, setMode] = useState<"view" | "edit" | "saved">("view");
  const headingId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (wasEditing.current && mode !== "edit") editButton.current?.focus();
    wasEditing.current = mode === "edit";
  }, [mode]);

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8 space-y-4 border-t pt-6"
    >
      <h2 className="text-dms-card-heading" id={headingId}>
        Personal profile
      </h2>
      {mode === "edit" ? (
        <ProfileEditor
          profile={profile}
          saveAction={saveAction}
          onClose={setMode}
        />
      ) : (
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-medium">Full name</dt>
            <dd className="wrap-anywhere">{profile.fullName}</dd>
          </div>
          <div>
            <dt className="font-medium">Account time zone</dt>
            <dd className="wrap-anywhere">{profile.timezone || "Not set"}</dd>
          </div>
          {profile.managedByCognito && (
            <div>
              <dt className="font-medium">Date of birth</dt>
              <dd>{profile.dateOfBirth || "Not provided"}</dd>
            </div>
          )}
        </dl>
      )}
      <output className={mode === "saved" ? "block text-sm" : "sr-only"}>
        {mode === "saved" ? "Profile saved." : ""}
      </output>
      {mode !== "edit" && (
        <Button
          onClick={() => setMode("edit")}
          ref={editButton}
          size="action"
          type="button"
          variant="outline"
        >
          Edit profile
        </Button>
      )}
    </section>
  );
}

function ProfileEditor({
  profile,
  saveAction,
  onClose,
}: ProfileFormProps & { onClose: (mode: "view" | "saved") => void }) {
  const [state, action, isPending] = useActionState(saveAction, {
    status: "idle",
  });
  const [changes, setChanges] = useState<Partial<ProfileFormProps["profile"]>>(
    {},
  );
  const fullNameInput = useRef<HTMLInputElement>(null);

  useEffect(() => fullNameInput.current?.focus(), []);
  useEffect(() => {
    if (state.status === "saved") onClose("saved");
  }, [onClose, state.status]);

  const errors = state.status === "error" ? state.fieldErrors : undefined;

  return (
    <form action={action} autoComplete="off" className="max-w-lg space-y-4">
      <FormField error={errors?.fullName?.[0]} label="Full name" required>
        {({ labelId: _labelId, ...field }) => (
          <Input
            {...field}
            autoComplete="off"
            className="h-11"
            name="fullName"
            onChange={(event) =>
              setChanges({ ...changes, fullName: event.currentTarget.value })
            }
            readOnly={isPending}
            ref={fullNameInput}
            required
            value={changes.fullName ?? profile.fullName}
          />
        )}
      </FormField>
      {profile.managedByCognito && (
        <>
          <FormField
            error={errors?.dateOfBirth?.[0]}
            label="Date of birth (optional)"
          >
            {({ labelId: _labelId, ...field }) => (
              <Input
                {...field}
                name="dateOfBirth"
                type="date"
                autoComplete="bday"
                defaultValue={profile.dateOfBirth ?? ""}
                readOnly={isPending}
              />
            )}
          </FormField>
          <FormField
            error={errors?.timezone?.[0]}
            label="Account time zone (optional)"
          >
            {({ labelId: _labelId, ...field }) => (
              <Input
                {...field}
                name="timezone"
                placeholder="Asia/Kathmandu"
                value={changes.timezone ?? profile.timezone}
                onChange={(event) =>
                  setChanges({
                    ...changes,
                    timezone: event.currentTarget.value,
                  })
                }
                readOnly={isPending}
              />
            )}
          </FormField>
          <Button
            disabled={isPending}
            onClick={() =>
              setChanges({ ...changes, timezone: getBrowserTimezone() })
            }
            type="button"
            variant="outline"
          >
            Use device time zone
          </Button>
        </>
      )}
      {state.status === "error" && (
        <p className="text-sm text-destructive" role="alert">
          {state.message}
        </p>
      )}
      <FormActions
        cancel={
          <Button
            size="action"
            disabled={isPending}
            onClick={() => onClose("view")}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
        }
        isPending={isPending}
        pendingLabel="Saving…"
        submitLabel="Save profile"
      />
    </form>
  );
}
