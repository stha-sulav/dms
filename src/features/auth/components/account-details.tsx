import { createHash } from "node:crypto";
import { BadgeCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { ReportEmailPreferences } from "@/features/reports/components/report-email-preferences";
import {
  type ReportEmailStatus,
  readReportEmailPreference,
} from "@/features/reports/server/report-email-preferences";
import { PhoneProfileForm } from "@/features/users/components/phone-profile-form";
import { ProfileForm } from "@/features/users/components/profile-form";
import { ProfilePhotoForm } from "@/features/users/components/profile-photo-form";
import { readPhotoState } from "@/features/users/server/async-photo-repository";
import { hasPendingPhoneChange } from "@/features/users/server/phone-change-state";
import {
  type PhoneProfileState,
  submitPhoneProfile,
} from "@/features/users/server/phone-profile-actions";
import {
  type ProfileState,
  submitProfile,
} from "@/features/users/server/profile-actions";
import {
  authorizeProfilePhoto,
  type ProfilePhotoState,
  submitProfilePhoto,
} from "@/features/users/server/profile-photo-actions";
import {
  accountPhotoDisplay,
  ownedCognitoPhotoKey,
} from "@/features/users/server/profile-photo-display";
import {
  asyncPhotoWritesEnabled,
  reportEmailPreferencesEnabled,
} from "@/server/aws/task2-api";
import { cognitoPhoneEnabled } from "@/server/config/profile-config";
import { reportServerError } from "@/server/report-server-error";

export async function AccountDetails() {
  const access = await getPermissionAccess("account:view-own");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const userId = access.user.id;
  const reportEmailStatus =
    access.role === "PATIENT" && reportEmailPreferencesEnabled()
      ? readReportEmailPreference(userId, "status")
      : undefined;
  const profileSubject = access.identity.sub;
  const cognito = access.cognitoProfile;
  const photoKey = cognito
    ? ownedCognitoPhotoKey(access.user.id, cognito.picture)
    : (access.user.photoObjectKey ?? null);
  const photo = await accountPhotoDisplay(access.user.id, photoKey);
  const pendingPhoto = asyncPhotoWritesEnabled()
    ? await readPhotoState(access.user.id).catch((error) => {
        reportServerError("Could not load pending profile picture", error);
        return undefined;
      })
    : undefined;
  const latestPhoto = pendingPhoto?.latest;
  const photoStatus = latestPhoto?.status;
  const pendingPhone = cognito
    ? await hasPendingPhoneChange(
        profileSubject,
        cognito.phoneVerified ? cognito.phone : undefined,
      )
    : false;

  async function saveProfileAction(state: ProfileState, formData: FormData) {
    "use server";
    return submitProfile(profileSubject, state, formData);
  }

  async function savePhotoAction(state: ProfilePhotoState, formData: FormData) {
    "use server";
    return submitProfilePhoto(
      profileSubject,
      photoKey,
      state,
      formData,
      cognito?.picture,
    );
  }

  async function savePhoneAction(state: PhoneProfileState, formData: FormData) {
    "use server";
    return submitPhoneProfile(profileSubject, state, formData);
  }

  async function saveReportEmailAction(
    _state: ReportEmailStatus,
    formData: FormData,
  ): Promise<ReportEmailStatus> {
    "use server";
    const action = formData.get("preference");
    if (action !== "status" && action !== "enable" && action !== "disable")
      return "unavailable";
    return readReportEmailPreference(userId, action);
  }

  const displayName = access.user.fullName.trim();
  return (
    <div className="space-y-6">
      <section
        aria-label="Profile summary"
        className="rounded-xl border bg-card p-6 text-card-foreground shadow-card"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col items-center gap-5 text-center sm:flex-row sm:items-center sm:text-start">
            <ProfilePhotoForm
              url={photo.url}
              hasPhoto={
                photo.override
                  ? photo.hasPhoto
                  : Boolean(cognito?.picture || photoKey)
              }
              pendingPhoto={
                latestPhoto?.status === "STAGING" ||
                latestPhoto?.status === "PROCESSING"
                  ? {
                      id: latestPhoto.id,
                      expiresAt: latestPhoto.expiresAt.toISOString(),
                    }
                  : undefined
              }
              lastUploadFailed={
                photoStatus === "FAILED" || photoStatus === "EXPIRED"
              }
              saveAction={savePhotoAction}
              authorizeAction={
                asyncPhotoWritesEnabled()
                  ? authorizeProfilePhoto.bind(null, profileSubject)
                  : undefined
              }
            />
            <div className="min-w-0">
              <h2 className="text-dms-h2 tracking-tight wrap-anywhere">
                {displayName || "Your account"}
              </h2>
              <p className="text-muted-foreground wrap-anywhere">
                {access.identity.email}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center rounded-full bg-primary-soft px-3 py-1 font-semibold text-dms-caption text-primary-soft-foreground tracking-wide">
              {access.role}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-3 py-1 font-medium text-dms-caption text-success-foreground">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-success"
              />
              Signed in
            </span>
          </div>
        </div>
      </section>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <ProfileForm
            key={createHash("sha256")
              .update(access.identity.sub)
              .digest("base64url")}
            profile={{
              fullName: access.user.fullName,
              timezone: cognito
                ? (cognito.zoneinfo ?? "")
                : access.user.timezone,
              dateOfBirth: cognito?.birthdate,
              managedByCognito: Boolean(cognito),
            }}
            saveAction={saveProfileAction}
          />
          {cognito && (
            <PhoneProfileForm
              phone={cognito.phone}
              verified={cognito.phoneVerified}
              hasPending={pendingPhone}
              canEdit={cognitoPhoneEnabled() && !cognito.usesSmsMfa}
              saveAction={savePhoneAction}
            />
          )}
        </div>
        <div className="min-w-0 space-y-6">
          {reportEmailStatus && (
            <ReportEmailPreferences
              initialStatus={await reportEmailStatus}
              saveAction={saveReportEmailAction}
            />
          )}
          <section
            aria-labelledby="account-details-heading"
            className="rounded-2xl border bg-card p-5 text-card-foreground shadow-card sm:p-6"
          >
            <h2 className="text-dms-h3" id="account-details-heading">
              Account details
            </h2>
            <dl className="mt-4 divide-y text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0">
                <dt className="text-muted-foreground">Email address</dt>
                <dd className="break-words font-medium">
                  {access.identity.email}
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <dt className="text-muted-foreground">Email verification</dt>
                <dd className="inline-flex items-center gap-1.5 font-medium text-success-foreground">
                  <BadgeCheck aria-hidden="true" className="size-4" />
                  Verified
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <dt className="text-muted-foreground">Application role</dt>
                <dd className="font-medium">{access.role}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 last:pb-0">
                <dt className="text-muted-foreground">Account status</dt>
                <dd className="inline-flex items-center gap-1.5 font-medium text-success-foreground">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full bg-success"
                  />
                  Enabled
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
