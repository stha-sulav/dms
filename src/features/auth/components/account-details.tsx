import Link from "next/link";
import { redirect } from "next/navigation";
import { submitLogout } from "@/features/auth/server/session-actions";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { Button } from "@/shared/components/ui/button";

export async function AccountDetails() {
  const access = await getPermissionAccess("account:view-own");
  if (access.status === "unauthenticated") redirect("/login");

  return (
    <>
      {access.status === "allowed" ? (
        <>
          <p className="mt-2 text-sm text-muted-foreground">Signed in</p>
          <dl className="mt-6 space-y-4 text-sm">
            <div>
              <dt className="font-medium">Full name</dt>
              <dd className="break-words">{access.user.fullName}</dd>
            </div>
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
              <dd>{access.user.role}</dd>
            </div>
            <div>
              <dt className="font-medium">Account status</dt>
              <dd>{access.user.status}</dd>
            </div>
          </dl>
          <Link
            className="mt-6 inline-block text-sm font-medium underline underline-offset-4"
            href={access.dashboardPath}
            prefetch={false}
          >
            Go to your dashboard
          </Link>
        </>
      ) : (
        <ProtectedAccessMessage access={access} />
      )}
      <form action={submitLogout} className="mt-6">
        <Button type="submit" variant="outline">
          Sign out
        </Button>
      </form>
    </>
  );
}
