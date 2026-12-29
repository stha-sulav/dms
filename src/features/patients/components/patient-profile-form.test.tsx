import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HealthProfileDetails } from "./health-profile-details";
import { DiabetesFields, profileDraft } from "./health-profile-fields";
import { PatientProfileForm } from "./patient-profile-form";

const profile = {
  dateOfBirth: "2000-02-29",
  diabetesType: "UNKNOWN",
  diagnosisDate: "2012-06-01",
  heightCm: "171.00",
  weightKg: null,
  contactNumber: null,
  targetGlucoseMin: null,
  targetGlucoseMax: null,
} as const;

test("an existing draft prefills health fields but requires an explicit diabetes type at setup", () => {
  const draft = profileDraft(profile, true);
  const {
    targetGlucoseMin: _min,
    targetGlucoseMax: _max,
    ...editable
  } = profile;
  assert.deepEqual(draft, {
    ...editable,
    diabetesType: "",
    weightKg: "",
    contactNumber: "",
  });
  const markup = renderToStaticMarkup(
    <DiabetesFields
      change={() => {}}
      disabled={false}
      draft={draft}
      today="2026-12-16"
    />,
  );
  assert.match(markup, /Select a diabetes type/);
  assert.match(markup, /role="combobox"/);
  assert.match(markup, /aria-labelledby="[^"]+"/);
  assert.match(markup, /Height \(cm\) \(optional\)/);
  assert.match(markup, /Weight \(kg\) \(optional\)/);
  assert.match(markup, /value="2012-06-01"/);
});

test("review data displays deliberate UNKNOWN and keeps empty measurements visibly optional", () => {
  const markup = renderToStaticMarkup(
    <HealthProfileDetails complete profile={profile} />,
  );
  assert.match(markup, /Not sure/);
  assert.match(markup, /171\.00 cm/);
  assert.match(markup, /Not provided/);
});

test("the editor displays saved values with initially inactive save and reset actions", () => {
  const markup = renderToStaticMarkup(
    <PatientProfileForm mode="edit" profile={profile} today="2026-12-16" />,
  );
  assert.match(markup, /Not sure/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Save changes<\/button>/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Reset changes<\/button>/);
});
