import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { PhoneProfileForm } from "@/features/users/components/phone-profile-form";
import { ProfileForm } from "@/features/users/components/profile-form";
import { ProfilePhotoForm } from "@/features/users/components/profile-photo-form";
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
  type ProfilePhotoState,
  submitProfilePhoto,
} from "@/features/users/server/profile-photo-actions";
import {
  ownedCognitoPhotoKey,
  profilePhotoUrl,
} from "@/features/users/server/profile-photo-display";
import { cognitoPhoneEnabled } from "@/server/config/profile-config";

export async function AccountDetails() {
  const access = await getPermissionAccess("account:view-own");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const profileSubject = access.identity.sub;
  const cognito = access.cognitoProfile;
  const photoKey = cognito
    ? ownedCognitoPhotoKey(access.user.id, cognito.picture)
    : (access.user.photoObjectKey ?? null);
  const photoUrl = await profilePhotoUrl(access.user.id, photoKey);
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

  return (
    <>
      <p className="mt-2 text-sm text-muted-foreground">Signed in</p>
      <ProfilePhotoForm
        url={photoUrl}
        hasPhoto={Boolean(cognito?.picture || photoKey)}
        saveAction={savePhotoAction}
      />
      <dl className="mt-6 grid gap-x-8 gap-y-5 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium">Email address</dt>
          <dd className="break-words">{access.identity.email}</dd>
        </div>
        <div>
          <dt className="font-medium">Email verification</dt>
          <dd>Verified</dd>
        </div>
        <div>
          <dt className="font-medium">Application role</dt>
          <dd>{access.role}</dd>
        </div>
        <div>
          <dt className="font-medium">Account status</dt>
          <dd>Enabled</dd>
        </div>
      </dl>
      <ProfileForm
        key={createHash("sha256")
          .update(access.identity.sub)
          .digest("base64url")}
        profile={{
          fullName: access.user.fullName,
          timezone: cognito ? (cognito.zoneinfo ?? "") : access.user.timezone,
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
    </>
  );
}
