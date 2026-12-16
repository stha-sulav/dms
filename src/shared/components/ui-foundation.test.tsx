import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import WorkspaceError from "@/app/(dashboard)/error";
import NotFound from "@/app/not-found";
import { DataTable } from "./data-table";
import { EmptyState, ErrorState } from "./feedback-states";
import { FormActions } from "./form-actions";
import { FormField, FormSection } from "./form-layout";
import { DashboardLoading } from "./loading-state";
import { PageHeader } from "./page-header";
import { renderWithAppRouter } from "./route-button-test-support";
import { Input } from "./ui/input";

test("PageHeader renders one H1 with optional description, metadata and usable actions", () => {
  const markup = renderToStaticMarkup(
    <PageHeader
      description="Review your workspace."
      metadata="Test workspace"
      primaryAction={<a href="/account">Open account</a>}
      secondaryActions={<button type="button">Dismiss</button>}
      title="A long workspace title that can wrap on narrow screens"
    />,
  );
  assert.equal(markup.match(/<h1\b/g)?.length, 1);
  assert.match(
    markup,
    /<h1[^>]*>A long workspace title that can wrap on narrow screens<\/h1>/,
  );
  assert.match(markup, /Review your workspace\..*Test workspace/);
  assert.match(markup, /href="\/account">Open account/);
  assert.match(markup, /type="button">Dismiss/);
});

test("loading skeletons announce the state and hide decorative content", () => {
  const markup = renderToStaticMarkup(<DashboardLoading />);
  assert.match(markup, /<output[^>]*>Loading workspace…<\/output>/);
  assert.match(markup, /aria-hidden="true".*data-slot="skeleton"/);
  assert.doesNotMatch(markup, /<main|href=|@example/);
});

test("the route error shows generic copy and uses the supplied retry action", () => {
  let retries = 0;
  const retry = () => {
    retries += 1;
  };
  const fallback = WorkspaceError({ retry });
  const markup = renderToStaticMarkup(fallback);
  assert.match(
    markup,
    /role="alert".*<h1[^>]*>We couldn’t load this page<\/h1>/,
  );
  assert.match(markup, /<button[^>]*type="button"[^>]*>Try again<\/button>/);
  assert.doesNotMatch(markup, /stack|SQL|Cognito/i);
  const message = ErrorState(fallback.props);
  message.props.actions.props.children[0].props.onClick();
  assert.equal(retries, 1);
});

test("the public not-found page offers an existing destination without adding account UI", () => {
  const markup = renderWithAppRouter(<NotFound />);
  assert.equal(markup.match(/<main\b/g)?.length, 1);
  assert.match(markup, /<h1[^>]*>Page not found<\/h1>/);
  assert.match(
    markup,
    /<button[^>]*data-destination="\/"[^>]*>Go to home page/,
  );
  assert.doesNotMatch(markup, /workspace navigation|Account menu/);
});

test("form fields associate the label, required state, help and error with the input", () => {
  const markup = renderToStaticMarkup(
    <FormSection description="Set a display preference." title="Preferences">
      <FormField
        description="Use a whole number."
        error="Enter a whole number."
        label="Page size"
        required
      >
        {({ labelId: _labelId, ...field }) => (
          <Input {...field} name="pageSize" required type="number" />
        )}
      </FormField>
    </FormSection>,
  );
  assert.match(
    markup,
    /<fieldset[^>]*aria-describedby="[^"]+".*<legend[^>]*>Preferences<\/legend>/,
  );
  const id = markup.match(/<label[^>]*for="([^"]+)"/)?.[1];
  assert.ok(id);
  const input = markup.match(/<input[^>]*>/)?.[0] ?? "";
  assert.ok(input.includes(`id="${id}"`));
  assert.ok(input.includes(`aria-describedby="${id}-help ${id}-error"`));
  assert.match(input, /aria-invalid="true"/);
  assert.match(input, /\brequired=""/);
  assert.ok(markup.includes(`id="${id}-help">Use a whole number.`));
  assert.ok(markup.includes(`id="${id}-error">Enter a whole number.`));
});

test("pending form actions disable submission and leave the supplied cancel link usable", () => {
  const markup = renderToStaticMarkup(
    <form>
      <FormActions
        cancel={<a href="/account">Cancel</a>}
        isPending
        submitLabel="Save"
      />
    </form>,
  );
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Submitting…<\/button>/);
  assert.match(markup, /href="\/account">Cancel/);
  assert.match(markup, /<output[^>]*>Submitting…<\/output>/);
});

const columns = [
  {
    id: "name",
    heading: <a href="/account?sort=name-desc">Name</a>,
    sort: "ascending" as const,
    cell: (row: { id: string; name: string }) => row.name,
  },
];

test("a ready table renders headers, rows, keyboard scroll access and real caller controls", () => {
  const markup = renderToStaticMarkup(
    <DataTable
      caption="Sample preferences"
      columns={columns}
      pagination={<a href="/account?page=2">Next page</a>}
      rowKey={(row) => row.id}
      state={{
        status: "ready",
        rows: [{ id: "fixture", name: "System" }],
        empty: "No results",
      }}
      toolbar={
        <input aria-label="Search preferences" name="search" type="search" />
      }
    />,
  );
  assert.match(
    markup,
    /role="region" aria-label="Sample preferences" tabindex="0"/,
  );
  assert.match(markup, /<caption[^>]*>Sample preferences<\/caption>/);
  assert.match(
    markup,
    /<th\b[^>]*aria-sort="ascending" scope="col"[^>]*><a[^>]*href="\/account\?sort=name-desc">Name/,
  );
  assert.match(markup, /<td[^>]*>System<\/td>/);
  assert.match(markup, /aria-label="Search preferences"/);
  assert.match(markup, /href="\/account\?page=2">Next page/);
  assert.doesNotMatch(markup, /No results|fixture/);
});

test("table states distinguish searching, loading and errors without rendering fake rows or pagination", () => {
  const empty = renderToStaticMarkup(
    <DataTable
      caption="Sample preferences"
      columns={columns}
      rowKey={(row) => row.id}
      state={{
        status: "ready",
        rows: [],
        empty: (
          <EmptyState
            description="Try a different search."
            kind="search"
            title="No matches"
          />
        ),
      }}
    />,
  );
  assert.match(empty, /<td[^>]*colSpan="1"[^>]*>.*No matches/i);

  for (const status of ["loading", "error"] as const) {
    const markup = renderToStaticMarkup(
      <DataTable
        caption="Sample preferences"
        columns={columns}
        pagination={<a href="/account?page=2">Next page</a>}
        rowKey={(row) => row.id}
        state={
          status === "loading"
            ? { status }
            : { status, feedback: <p>Could not load preferences</p> }
        }
      />,
    );
    assert.match(
      markup,
      status === "loading" ? /Loading table…/ : /Could not load preferences/,
    );
    assert.doesNotMatch(markup, /<table|Next page/);
  }
});
