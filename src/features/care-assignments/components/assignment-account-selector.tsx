"use client";

import { type FormEvent, useRef, useState, useTransition } from "react";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import type {
  AccountOption,
  AssignmentPage,
  SelectorRole,
} from "../admin-assignment-types";
import { searchEligibleAssignmentAccounts } from "../server/assignment-actions";
import { professionalLabels, readFailureMessage } from "./assignment-display";

export function AssignmentAccountSelector({
  accountRole: role,
  selection,
  onSelect,
  disabled,
}: {
  accountRole: SelectorRole;
  selection: AccountOption | null;
  onSelect: (selection: AccountOption) => void;
  disabled: boolean;
}) {
  const label = role === "PATIENT" ? "Patient" : professionalLabels[role];
  const [page, setPage] = useState<AssignmentPage<AccountOption> | null>(null);
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const [continuation, setContinuation] = useState<string | undefined>();

  function search(search: string, cursor?: string) {
    if (running.current || disabled) return;
    running.current = true;
    setQuery(search);
    setContinuation(cursor);
    startTransition(async () => {
      try {
        setPage(
          await searchEligibleAssignmentAccounts({ role, search }, cursor),
        );
      } catch {
        setPage({ status: "unavailable" });
      } finally {
        running.current = false;
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    search(String(data.get("search") ?? ""));
  }

  return (
    <form onSubmit={submit} className="min-w-0">
      <FormSection title={`Find ${label.toLowerCase()}`}>
        <FormField label={`${label} name`}>
          {({ labelId: _, ...field }) => (
            <Input
              {...field}
              type="search"
              name="search"
              maxLength={150}
              disabled={disabled}
            />
          )}
        </FormField>
        <Button
          type="submit"
          variant="outline"
          size="action"
          disabled={pending || disabled}
        >
          Search {label.toLowerCase()}s
        </Button>
        {pending && (
          <output className="block text-dms-secondary">
            Checking eligible accounts…
          </output>
        )}
        {!pending && page?.status === "ready" && (
          <>
            {page.rows.length === 0 ? (
              <p className="text-dms-secondary text-muted-foreground">
                {page.next
                  ? "No eligible matches in this batch. More accounts are available."
                  : "No eligible matches in the remaining accounts."}
              </p>
            ) : (
              <ul
                aria-label={`Eligible ${label.toLowerCase()}s`}
                className="space-y-2"
              >
                {page.rows.map((row) => (
                  <li key={row.reference}>
                    <Button
                      type="button"
                      variant={
                        selection?.reference === row.reference
                          ? "secondary"
                          : "outline"
                      }
                      size="action"
                      aria-pressed={selection?.reference === row.reference}
                      disabled={disabled}
                      onClick={() => onSelect(row)}
                      className="w-full justify-start wrap-anywhere"
                    >
                      {row.name}{" "}
                      <span className="text-xs text-muted-foreground">
                        Profile {row.profileCode}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {page.next && (
              <Button
                type="button"
                size="action"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  if (page.next) search(query, page.next);
                }}
              >
                Next results
              </Button>
            )}
          </>
        )}
        {!pending && page && page.status !== "ready" && (
          <>
            <p role="alert" className="text-dms-secondary">
              {readFailureMessage(page)}
            </p>
            {page.status === "unavailable" && (
              <Button
                type="button"
                size="action"
                variant="outline"
                disabled={disabled}
                onClick={() => search(query, continuation)}
              >
                Retry search
              </Button>
            )}
          </>
        )}
      </FormSection>
    </form>
  );
}
