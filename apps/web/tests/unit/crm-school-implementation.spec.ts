import test from "node:test";
import assert from "node:assert/strict";
import { schoolTrackingUrl, schoolIntakeUrl } from "../../src/lib/crm/school-implementation";

test("the school links stay canonical from preview and production", () => {
  assert.equal(schoolIntakeUrl, "https://app.klasse.ao/onboarding");
  assert.equal(schoolTrackingUrl(" abcd-1234-aaf5 "), "https://app.klasse.ao/onboarding/acompanhar/ABCD-1234-AAF5");
});

test("invalid or absent tokens never create a link", () => {
  for (const invalid of [undefined, null, "", "ABCD-1234-AAF5?ref=x", "/ABCD-1234-AAF5", "https://app.klasse.ao"]) {
    assert.equal(schoolTrackingUrl(invalid), null);
  }
});
