import Link from "next/link";
import { EmptyState } from "@/shared/components/feedback-states";
import { buttonVariants } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-16">
      <EmptyState
        description="Check the address or return to the home page."
        heading="h1"
        kind="search"
        primaryAction={
          <Link className={cn(buttonVariants(), "min-h-11")} href="/">
            Go to home page
          </Link>
        }
        title="Page not found"
      />
    </main>
  );
}
