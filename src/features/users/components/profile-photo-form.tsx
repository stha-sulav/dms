"use client";

import { Pencil } from "lucide-react";
import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { pollPhotoStatus } from "../photo-status-polling";
import {
  LEGACY_PROFILE_PHOTO_MAX_BYTES,
  type PendingProfilePhoto,
  PROFILE_PHOTO_ACCEPT,
  PROFILE_PHOTO_MAX_BYTES,
} from "../profile-photo";
import type {
  authorizeProfilePhoto,
  ProfilePhotoState,
} from "../server/profile-photo-actions";

/** The profile avatar with a pencil control; choosing a file uploads it. */
export function ProfilePhotoForm({
  url,
  hasPhoto,
  pendingPhoto,
  lastUploadFailed,
  saveAction,
  authorizeAction,
}: {
  url?: string;
  hasPhoto: boolean;
  pendingPhoto?: PendingProfilePhoto;
  lastUploadFailed?: boolean;
  saveAction: (
    state: ProfilePhotoState,
    data: FormData,
  ) => Promise<ProfilePhotoState>;
  authorizeAction?: (
    request: unknown,
  ) => ReturnType<typeof authorizeProfilePhoto>;
}) {
  const [state, action, pending] = useActionState(saveAction, {
    status: "idle",
  });
  const [fileError, setFileError] = useState<string>();
  const [asyncState, setAsyncState] = useState<ProfilePhotoState>({
    status: "idle",
  });
  const [upload, setUpload] = useState<PendingProfilePhoto>();
  const [settledId, setSettledId] = useState<string>();
  const [pausedId, setPausedId] = useState<string>();
  const [isMutating, setIsMutating] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const busy = useRef(false);
  const pendingUpload = upload ?? pendingPhoto;
  const hasPendingPhoto = Boolean(
    pendingUpload && pendingUpload.id !== settledId,
  );
  const checkId = hasPendingPhoto ? pendingUpload?.id : undefined;
  const expiresAt = pendingUpload?.expiresAt;
  const status = authorizeAction ? asyncState : state;
  const isUpdating = pending || isMutating;
  const isDisabled = isUpdating || isChecking;
  const limitLabel = authorizeAction ? "5 MiB" : "768 KiB";
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const chooseLabel = hasPhoto
    ? "Choose a replacement picture"
    : "Choose a profile picture";

  const checkStatus = useCallback(
    async (id: string) => {
      if (busy.current) return true;
      busy.current = true;
      setIsChecking(true);
      try {
        const form = new FormData();
        form.set("intent", "check");
        form.set("uploadId", id);
        const result = await saveAction({ status: "idle" }, form);
        setAsyncState(result);
        if (result.status === "processing") return true;
        setFileError(undefined);
        setSettledId(id);
        setUpload((previous) => (previous?.id === id ? undefined : previous));
        return false;
      } catch {
        return true;
      } finally {
        busy.current = false;
        setIsChecking(false);
      }
    },
    [saveAction],
  );

  useEffect(() => {
    if (!checkId || !expiresAt || isMutating || pausedId === checkId) return;
    return pollPhotoStatus(
      expiresAt,
      () => checkStatus(checkId),
      () => setPausedId(checkId),
    );
  }, [checkId, expiresAt, isMutating, pausedId, checkStatus]);

  async function uploadPhoto(file: File) {
    if (!authorizeAction || busy.current) return;
    busy.current = true;
    setIsMutating(true);
    setAsyncState({ status: "idle" });
    try {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        await file.arrayBuffer(),
      );
      const result = await authorizeAction({
        contentType: file.type,
        contentLength: file.size,
        sha256: Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
      });
      if (result.status !== "authorized") {
        setAsyncState(result);
        return;
      }
      setUpload(result.pendingPhoto);
      setAsyncState({
        status: "processing",
        message: "Your picture is processing.",
      });
      const response = await fetch(result.url, {
        method: "PUT",
        headers: result.headers,
        // A File lets Fetch supply the signed Content-Length itself.
        body: file,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok && ![409, 412].includes(response.status))
        setFileError(
          "The upload could not be confirmed. You can choose the picture again.",
        );
    } catch {
      setFileError(
        "The upload could not be confirmed. You can choose the picture again.",
      );
    } finally {
      busy.current = false;
      setIsMutating(false);
    }
  }

  async function removePhoto() {
    if (busy.current) return;
    busy.current = true;
    setIsMutating(true);
    setFileError(undefined);
    try {
      const data = new FormData();
      data.set("intent", "remove");
      const result = await saveAction({ status: "idle" }, data);
      setAsyncState(result);
      if (result.status === "saved") {
        setSettledId(pendingUpload?.id);
        setUpload(undefined);
      }
    } catch {
      setFileError("Could not remove the picture. Try again.");
    } finally {
      busy.current = false;
      setIsMutating(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2 sm:items-start">
      <form
        action={authorizeAction ? undefined : action}
        className="relative size-24 shrink-0"
      >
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
          disabled={isDisabled}
          id={inputId}
          name="photo"
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            const maxBytes = authorizeAction
              ? PROFILE_PHOTO_MAX_BYTES
              : LEGACY_PROFILE_PHOTO_MAX_BYTES;
            if (file && (file.size === 0 || file.size > maxBytes)) {
              input.value = "";
              setFileError(`Choose a non-empty image up to ${limitLabel}.`);
              return;
            }
            setFileError(undefined);
            if (file && authorizeAction) {
              input.value = "";
              void uploadPhoto(file);
            } else if (file) input.form?.requestSubmit();
          }}
          required
          type="file"
        />
        <label
          className={cn(
            "absolute -right-1 -bottom-1 grid size-9 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground shadow-card ring-4 ring-card transition-colors duration-150 ease-out hover:bg-primary-hover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
            isDisabled && "pointer-events-none opacity-60",
          )}
          htmlFor={inputId}
          title={chooseLabel}
        >
          <Pencil aria-hidden="true" className="size-4" />
          <span className="sr-only">{chooseLabel}</span>
        </label>
        <p className="sr-only" id={hintId}>
          JPEG, PNG, or WebP, up to {limitLabel}.
        </p>
        {!authorizeAction && (
          <Button className="sr-only" disabled={pending} type="submit">
            {hasPhoto ? "Replace picture" : "Upload picture"}
          </Button>
        )}
      </form>
      {(hasPhoto || hasPendingPhoto) && (
        <form action={authorizeAction ? removePhoto : action}>
          <input type="hidden" name="intent" value="remove" />
          <Button
            className="h-8 px-2 text-muted-foreground text-xs hover:text-destructive"
            disabled={isDisabled}
            type="submit"
            variant="ghost"
          >
            {hasPhoto ? "Remove picture" : "Cancel upload"}
          </Button>
        </form>
      )}
      {checkId && (
        <Button
          disabled={isDisabled}
          onClick={() => void checkStatus(checkId)}
          type="button"
          variant="outline"
          size="sm"
        >
          Check again
        </Button>
      )}
      <div aria-live="polite" className="max-w-56 text-xs">
        {isUpdating && <output className="block">Updating picture…</output>}
        {!isUpdating && hasPendingPhoto && (
          <output className="block">
            {pausedId === checkId
              ? "Waiting for your picture. Select Check again to see its status."
              : "Your picture is processing."}
          </output>
        )}
        {!isUpdating &&
          !fileError &&
          status.status === "idle" &&
          lastUploadFailed && (
            <p className="text-destructive">
              The previous upload did not finish. Choose a picture to try again.
            </p>
          )}
        {!isUpdating && fileError && (
          <p className="text-destructive" role="alert">
            {fileError}
          </p>
        )}
        {!isUpdating && status.status === "error" && (
          <p className="text-destructive" role="alert">
            {status.message}
          </p>
        )}
        {!isUpdating && status.status === "saved" && (
          <output className="block text-success-foreground">
            {status.message}
          </output>
        )}
      </div>
    </div>
  );
}
