import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { withAppRouter } from "@/shared/components/route-button-test-support";
import type { AssignmentSummary } from "../admin-assignment-types";
import { AssignmentDetailsView } from "./assignment-details-view";
import { AssignmentDirectoryResults } from "./assignment-directory-view";
import { assignmentLifecycleActions } from "./assignment-lifecycle-controls";
import { NewAssignmentForm } from "./new-assignment-form";

const row: AssignmentSummary = {
  id: "83ad194e-9b00-4f5b-94cb-2cf1c5f340fd",
  patientName: "Synthetic Patient",
  providerName: "Synthetic Doctor",
  careScope: "MEDICAL",
  status: "PENDING",
  assignedAt: "2026-12-16T12:00:00.000001Z",
  revokedAt: null,
};

test("new assignment has labelled selectors and requires both selections", () => {
  const html = renderToStaticMarkup(withAppRouter(<NewAssignmentForm />));
  assert.match(html, /<label[^>]*>Professional role<\/label>/);
  assert.match(html, /<label[^>]*>Patient name<\/label>/);
  assert.match(html, /<label[^>]*>Doctor name<\/label>/);
  assert.match(html, /value="NUTRITIONIST"/);
  assert.match(html, /md:grid-cols-2/);
  assert.match(
    html,
    /<button[^>]*disabled[^>]*>Create pending assignment<\/button>/,
  );
  assert.doesNotMatch(html, /name="careScope"|name="actor"|name="assignedAt"/);
});

test("directory offers narrow cards and a labelled wide table without fabricated dates", () => {
  const html = renderToStaticMarkup(
    <AssignmentDirectoryResults
      rows={[{ ...row, careScope: null, status: "ACTIVE" }]}
    />,
  );
  assert.match(html, /lg:hidden/);
  assert.match(html, /lg:block/);
  assert.match(html, /aria-label="Care assignments"/);
  assert.match(html, /Unclassified/);
  assert.match(html, /Professional access blocked/);
  assert.doesNotMatch(html, /Activated|diagnosis|medication|token/i);
});

test("assignment details render only actions available for persisted status and scope", () => {
  for (const [status, careScope, included, omitted] of [
    ["PENDING", "MEDICAL", "Activate assignment", "Revoke assignment"],
    ["PENDING", null, "Cancel assignment", "Activate assignment"],
    ["ACTIVE", null, "Professional access is blocked", "Activate assignment"],
    ["ACTIVE", "MEDICAL", "Revoke assignment", "Cancel assignment"],
    [
      "REVOKED",
      "MEDICAL",
      "retained in assignment history",
      "Revoke assignment",
    ],
  ] as const) {
    const html = renderToStaticMarkup(
      withAppRouter(
        <AssignmentDetailsView assignment={{ ...row, status, careScope }} />,
      ),
    );
    assert.ok(html.includes(included));
    assert.ok(!html.includes(omitted));
    assert.doesNotMatch(html, /Reactivate|Modify scope|Change patient/);
  }
});

test("confirmation copy distinguishes activation, pending cancellation and active revocation", () => {
  const pending = assignmentLifecycleActions(row);
  assert.deepEqual(
    pending.map(({ label, expectedStatus }) => [label, expectedStatus]),
    [
      ["Activate assignment", "PENDING"],
      ["Cancel assignment", "PENDING"],
    ],
  );
  assert.match(
    pending[0].description,
    /approved care scope.*Patient consent is a separate requirement/,
  );
  const active = assignmentLifecycleActions({ ...row, status: "ACTIVE" });
  assert.deepEqual(
    active.map(({ label, expectedStatus }) => [label, expectedStatus]),
    [["Revoke assignment", "ACTIVE"]],
  );
  assert.match(
    active[0].description,
    /preserves clinical records and assignment history.*Previously delivered data cannot be recalled/,
  );
  assert.deepEqual(
    assignmentLifecycleActions({ ...row, status: "REVOKED" }),
    [],
  );
});
