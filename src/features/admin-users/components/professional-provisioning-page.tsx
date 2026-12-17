import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { BrowserTime } from "@/shared/components/browser-time";
import { PageHeader } from "@/shared/components/page-header";
import {
  provisioningLabel,
  provisioningStageLabels,
} from "../professional-provisioning-labels";
import { getProfessionalCognito } from "../server/cognito-admin";
import {
  hasOnlyProfessionalGroup,
  matchesProfessionalAccount,
  professionalProvisioningEnabled,
} from "../server/professional-provisioning";
import {
  getProfessionalOperation,
  INVITATION_COOLDOWN_MS,
  listProfessionalOperations,
  PROVISIONING_PAGE_SIZE,
} from "../server/professional-provisioning-repository";
import { roleLabels } from "./account-labels";
import {
  ProfessionalCreationForm,
  ProfessionalRecoveryForm,
} from "./professional-provisioning-form";

const linkStyle = "text-sm font-medium underline underline-offset-4";

export async function ProfessionalProvisioningPage({
  mode,
  id,
  before,
}: {
  mode: "create" | "list" | "detail";
  id?: string;
  before?: string | string[];
}) {
  const access = await getPermissionAccess("users:manage", {
    requireEnabled: true,
  });
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  if (access.role !== "ADMIN")
    return <ProtectedAccessMessage access={{ status: "forbidden" }} />;
  const title =
    mode === "create"
      ? "Create professional account"
      : mode === "detail"
        ? "Provisioning operation"
        : "Unresolved provisioning operations";
  let content: React.ReactNode;
  if (!professionalProvisioningEnabled()) {
    content = (
      <p className="text-sm text-muted-foreground">
        Professional provisioning is disabled until the owner completes release
        testing.
      </p>
    );
  } else if (mode === "create") {
    content = <ProfessionalCreationForm />;
  } else {
    const cognito = getProfessionalCognito();
    if (!cognito) {
      content = <Unavailable />;
    } else if (mode === "list") {
      const cursor = z.uuid().safeParse(before);
      const operations = await listProfessionalOperations(
        cognito.pool,
        cursor.data,
      ).catch(() => null);
      const page = operations?.slice(0, PROVISIONING_PAGE_SIZE);
      content = !page ? (
        <Unavailable />
      ) : (
        <div className="space-y-4">
          {page.length === 0 ? (
            <p>No unresolved operations.</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {page.map((operation) => (
                <li key={operation.id} className="space-y-1 p-4">
                  <Link
                    href={`/admin/users/provisioning/${operation.id}`}
                    className={`${linkStyle} wrap-anywhere`}
                  >
                    {operation.normalizedEmail}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {roleLabels[operation.requestedRole]} ·{" "}
                    {provisioningLabel(operation)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {operations && operations.length > PROVISIONING_PAGE_SIZE && (
            <Link
              className={linkStyle}
              href={`/admin/users/provisioning?before=${page.at(-1)?.id}`}
            >
              More operations
            </Link>
          )}
        </div>
      );
    } else {
      if (!z.uuid().safeParse(id).success || !id) notFound();
      const operation = await getProfessionalOperation(cognito.pool, id).catch(
        () => null,
      );
      if (operation === undefined) notFound();
      if (!operation) {
        content = <Unavailable />;
      } else {
        const canCheckInvitation =
          !operation.reviewRequired &&
          (operation.stage === "READY_TO_INVITE" ||
            operation.stage === "INVITATION_ACCEPTED");
        const providerState = canCheckInvitation
          ? await (async () => {
              const account = await cognito.read(operation.normalizedEmail);
              if (
                !account?.identity ||
                account.enabled !== "enabled" ||
                !matchesProfessionalAccount(account, operation) ||
                !hasOnlyProfessionalGroup(
                  await cognito.groups(account.identity.username),
                  operation.requestedRole,
                )
              )
                return "blocked";
              if (account.emailVerification === "verified") return "verified";
              if (account.confirmation === "CONFIRMED")
                return "password-completed";
              return account.confirmation === "FORCE_CHANGE_PASSWORD"
                ? "eligible"
                : "blocked";
            })().catch(() => "unavailable")
          : "deferred";
        const inviteAt =
          operation.lastInvitationAttemptAt &&
          new Date(
            operation.lastInvitationAttemptAt.getTime() +
              INVITATION_COOLDOWN_MS,
          );
        const coolingDown = !!inviteAt && inviteAt.getTime() > Date.now();
        const status =
          providerState === "verified"
            ? "Email verified"
            : provisioningLabel(operation);
        const outcome = operation.reviewRequired
          ? "The owner must check the account and operation in Cognito."
          : operation.pendingWrite === "invite"
            ? "Cognito may have accepted the invitation request."
            : operation.lastErrorCode
              ? "The last request needs follow-up."
              : operation.completedAt
                ? "Cognito accepted a request. Mailbox delivery is unconfirmed."
                : "Awaiting completion.";
        const eligibility =
          operation.reviewRequired || providerState === "blocked" ? (
            "Requires account review"
          ) : providerState === "verified" ||
            providerState === "password-completed" ? (
            "Password already set"
          ) : providerState === "unavailable" ? (
            "Could not confirm eligibility"
          ) : coolingDown && inviteAt ? (
            <>
              Retry after <BrowserTime instant={inviteAt.toISOString()} />
            </>
          ) : providerState === "eligible" ? (
            "Eligible after final server verification"
          ) : (
            "Requires completed identity and group checks"
          );
        const mode = operation.lastInvitationAttemptAt ? "resend" : "recover";
        content = (
          <div className="space-y-4 rounded-xl border bg-card p-5">
            <dl className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["Account email", operation.normalizedEmail],
                  ["Requested role", roleLabels[operation.requestedRole]],
                  [
                    "Last confirmed stage",
                    provisioningStageLabels[operation.stage],
                  ],
                  ["Status", status],
                  ["Outcome", outcome],
                  ["Invitation eligibility", eligibility],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-dms-label">{label}</dt>
                  <dd className="wrap-anywhere text-sm text-muted-foreground">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            {!operation.reviewRequired &&
              (mode === "recover" || providerState === "eligible") &&
              !coolingDown && (
                <ProfessionalRecoveryForm id={operation.id} mode={mode} />
              )}
            {!operation.reviewRequired &&
              providerState === "blocked" &&
              mode === "resend" && (
                <ProfessionalRecoveryForm id={operation.id} mode="recover" />
              )}
          </div>
        );
      }
    }
  }
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={title} />
      <div className="flex flex-wrap gap-4">
        <Link href="/admin/users" className={linkStyle}>
          User management
        </Link>
        {mode !== "list" && (
          <Link href="/admin/users/provisioning" className={linkStyle}>
            Unresolved operations
          </Link>
        )}
        {mode === "list" && professionalProvisioningEnabled() && (
          <Link href="/admin/users/new" className={linkStyle}>
            Create professional account
          </Link>
        )}
      </div>
      {content}
    </div>
  );
}

function Unavailable() {
  return (
    <p className="text-sm text-muted-foreground">
      Provisioning records are temporarily unavailable. Reload to try again.
    </p>
  );
}
