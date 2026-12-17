"use client";

import { ErrorState } from "@/shared/components/feedback-states";
import "./globals.css";

export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <main className="mx-auto max-w-lg px-4 py-12">
          <ErrorState
            description="Try again to reload this page."
            heading="h1"
            retry={retry}
            title="We couldn't load this page"
          />
        </main>
      </body>
    </html>
  );
}
