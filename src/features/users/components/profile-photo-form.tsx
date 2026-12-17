"use client";

import { useActionState, useState } from "react";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  PROFILE_PHOTO_ACCEPT,
  PROFILE_PHOTO_MAX_BYTES,
} from "../profile-photo";
import type { ProfilePhotoState } from "../server/profile-photo-actions";

export function ProfilePhotoForm({
  url,
  hasPhoto,
  saveAction,
}: {
  url?: string;
  hasPhoto: boolean;
  saveAction: (
    state: ProfilePhotoState,
    data: FormData,
  ) => Promise<ProfilePhotoState>;
}) {
  const [state, action, pending] = useActionState(saveAction, {
    status: "idle",
  });
  const [fileError, setFileError] = useState<string>();
  return (
    <div className="mt-6">
      <FormSection title="Profile picture">
        <ProfileAvatar className="size-20" url={url} />
        <form action={action} className="space-y-3">
          <input type="hidden" name="intent" value="save" />
          <FormField
            label={
              hasPhoto
                ? "Choose a replacement picture"
                : "Choose a profile picture"
            }
            error={fileError}
          >
            {({ labelId: _labelId, ...field }) => (
              <Input
                {...field}
                accept={PROFILE_PHOTO_ACCEPT}
                className="h-auto min-h-11"
                disabled={pending}
                name="photo"
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  if (file && file.size > PROFILE_PHOTO_MAX_BYTES) {
                    input.value = "";
                    setFileError("Choose an image up to 768 KiB.");
                  } else setFileError(undefined);
                }}
                required
                type="file"
              />
            )}
          </FormField>
          <p className="text-sm text-muted-foreground">
            JPEG, PNG, or WebP, up to 768 KiB.
          </p>
          <Button type="submit" disabled={pending}>
            {hasPhoto ? "Replace picture" : "Upload picture"}
          </Button>
        </form>
        {hasPhoto && (
          <form action={action}>
            <input type="hidden" name="intent" value="remove" />
            <Button type="submit" variant="outline" disabled={pending}>
              Remove picture
            </Button>
          </form>
        )}
        {pending && (
          <output className="block text-sm">Updating profile picture…</output>
        )}
        {!pending && state.status === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {state.message}
          </p>
        )}
        {!pending && state.status === "saved" && (
          <output className="block text-sm">{state.message}</output>
        )}
      </FormSection>
    </div>
  );
}
