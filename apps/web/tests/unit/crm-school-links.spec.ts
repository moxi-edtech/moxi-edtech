import assert from "node:assert/strict";
import test from "node:test";
import {schoolTrackingUrl,SCHOOL_APPLICATION_URL,onboardingAdminPath} from "../../src/lib/crm/school-links";
test("public school URLs use the stable app domain and existing tracking format",()=>{
 assert.equal(SCHOOL_APPLICATION_URL,"https://app.klasse.ao/onboarding");
 assert.equal(schoolTrackingUrl("aaaa-bbbb-cccc","pendente"),"https://app.klasse.ao/onboarding/acompanhar/AAAA-BBBB-CCCC");
 assert.equal(schoolTrackingUrl("AAAA-BBBB-CCCC","cancelado"),null);
 assert.equal(schoolTrackingUrl("https://example.invalid"),null);
 assert.equal(schoolTrackingUrl(null),null);
 assert.equal(onboardingAdminPath("a?b"),"/super-admin/onboarding?request=a%3Fb");
});
