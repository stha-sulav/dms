import Link from "next/link";
import { SessionRenewal } from "@/features/auth/components/session-renewal";
import type { ProtectedAccessFailure } from "../server/authorization";

export function ProtectedAccessMessage({
  access,
}: {
  access: ProtectedAccessFailure;
}) {
  switch (access.status) {
    case "renewable":
      return <SessionRenewal />;
    case "unavailable":
      return (
        <p className="mt-2 text-sm text-muted-foreground">
          Your session could not be checked. Reload this page to try again.
        </p>
      );
    case "forbidden":
      return access.dashboardPath ? (
        <>
          <p className="mt-2 text-sm text-muted-foreground">
            Your role does not have access to this page.
          </p>
          <Link
            className="mt-4 inline-block underline underline-offset-4"
            href={access.dashboardPath}
            prefetch={false}
          >
            Go to your dashboard
          </Link>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          Your account cannot access the application. Contact your account
          administrator for help.
        </p>
      );
  }
}
