import { EmptyState } from "@/shared/components/feedback-states";
import { RouteButton } from "@/shared/components/route-button";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-16">
      <EmptyState
        description="Check the address or return to the home page."
        heading="h1"
        kind="search"
        primaryAction={
          <RouteButton variant="default" href="/">
            Go to home page
          </RouteButton>
        }
        title="Page not found"
      />
    </main>
  );
}
