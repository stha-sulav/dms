import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { ProfileForm } from "@/features/users/components/profile-form";
import {
  type ProfileState,
  submitProfile,
} from "@/features/users/server/profile-actions";

export async function AccountDetails() {
  const access = await getPermissionAccess("account:view-own");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const profileSubject = access.identity.sub;

  async function saveProfileAction(state: ProfileState, formData: FormData) {
    "use server";
    return submitProfile(profileSubject, state, formData);
  }

  return (
    <>
      <p className="mt-2 text-sm text-muted-foreground">Signed in</p>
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
          timezone: access.user.timezone,
        }}
        saveAction={saveProfileAction}
      />
    </>
  );
}
