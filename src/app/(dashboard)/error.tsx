"use client";

import { ErrorState } from "@/shared/components/feedback-states";

export default function WorkspaceError({ retry }: { retry: () => void }) {
  return (
    <ErrorState
      description="Try again to reload this page."
      heading="h1"
      retry={retry}
      title="We couldn’t load this page"
    />
  );
}
