"use client";

import { Pencil } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import {
  PROFILE_PHOTO_ACCEPT,
  PROFILE_PHOTO_MAX_BYTES,
} from "../profile-photo";
import type { ProfilePhotoState } from "../server/profile-photo-actions";

/** The profile avatar with a pencil control; choosing a file uploads it. */
export function ProfilePhotoForm({
  url,
  hasPhoto,
  hasPendingPhoto,
  lastUploadFailed,
  saveAction,
}: {
  url?: string;
  hasPhoto: boolean;
  hasPendingPhoto?: boolean;
  lastUploadFailed?: boolean;
  saveAction: (
    state: ProfilePhotoState,
    data: FormData,
  ) => Promise<ProfilePhotoState>;
}) {
  const [state, action, pending] = useActionState(saveAction, {
    status: "idle",
  });
  const [fileError, setFileError] = useState<string>();
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const chooseLabel = hasPhoto
    ? "Choose a replacement picture"
    : "Choose a profile picture";

  return (
    <div className="flex flex-col items-center gap-2 sm:items-start">
      <form action={action} className="relative size-24 shrink-0">
        <input type="hidden" name="intent" value="save" />
        <ProfileAvatar
          className="size-24 shadow-raised ring-4 ring-card"
          url={url}
        />
        <input
          accept={PROFILE_PHOTO_ACCEPT}
          aria-describedby={hintId}
          aria-invalid={fileError ? true : undefined}
          className="peer sr-only"
          disabled={pending}
          id={inputId}
          name="photo"
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (file && file.size > PROFILE_PHOTO_MAX_BYTES) {
              input.value = "";
              setFileError("Choose an image up to 768 KiB.");
              return;
            }
            setFileError(undefined);
            if (file) input.form?.requestSubmit();
          }}
          required
          type="file"
        />
        <label
          className={cn(
            "absolute -right-1 -bottom-1 grid size-9 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground shadow-card ring-4 ring-card transition-colors duration-150 ease-out hover:bg-primary-hover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
            pending && "pointer-events-none opacity-60",
          )}
          htmlFor={inputId}
          title={chooseLabel}
        >
          <Pencil aria-hidden="true" className="size-4" />
          <span className="sr-only">{chooseLabel}</span>
        </label>
        <p className="sr-only" id={hintId}>
          JPEG, PNG, or WebP, up to 768 KiB.
        </p>
        {/* Choosing a file submits automatically; this keeps a keyboard and no-script path. */}
        <Button className="sr-only" disabled={pending} type="submit">
          {hasPhoto ? "Replace picture" : "Upload picture"}
        </Button>
      </form>
      {(hasPhoto || hasPendingPhoto) && (
        <form action={action}>
          <input type="hidden" name="intent" value="remove" />
          <Button
            className="h-8 px-2 text-muted-foreground text-xs hover:text-destructive"
            disabled={pending}
            type="submit"
            variant="ghost"
          >
            {hasPhoto ? "Remove picture" : "Cancel upload"}
          </Button>
        </form>
      )}
      {(hasPendingPhoto || state.status === "processing") && (
        <form action={action}>
          <input type="hidden" name="intent" value="check" />
          <Button disabled={pending} type="submit" variant="outline" size="sm">
            Check picture status
          </Button>
        </form>
      )}
      <div aria-live="polite" className="max-w-56 text-xs">
        {pending && <output className="block">Updating picture…</output>}
        {!pending && !fileError && state.status === "processing" && (
          <output className="block">{state.message}</output>
        )}
        {!pending &&
          !fileError &&
          state.status === "idle" &&
          hasPendingPhoto && (
            <output className="block">Your picture is processing.</output>
          )}
        {!pending &&
          !fileError &&
          state.status === "idle" &&
          lastUploadFailed && (
            <p className="text-destructive">
              The previous upload did not finish. Choose a picture to try again.
            </p>
          )}
        {!pending && fileError && (
          <p className="text-destructive" role="alert">
            {fileError}
          </p>
        )}
        {!pending && !fileError && state.status === "error" && (
          <p className="text-destructive" role="alert">
            {state.message}
          </p>
        )}
        {!pending && !fileError && state.status === "saved" && (
          <output className="block text-success-foreground">
            {state.message}
          </output>
        )}
      </div>
    </div>
  );
}
