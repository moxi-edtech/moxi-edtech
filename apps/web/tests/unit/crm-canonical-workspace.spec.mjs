import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = p => readFileSync(new URL("../../src/" + p, import.meta.url), "utf8");
test("internal and original partner CRM share the pipeline layout but retain separate data authorization", () => {
  const internal = read("components/super-admin/InternalCrm.tsx");
  const partner = read("app/parceiros/[codigo]/page.tsx");
  assert.match(internal, /<CommercialPipeline leads=\{data.leads\}/);
  assert.match(partner, /<CommercialPipeline leads=\{crmLeads\}/);
  assert.match(internal, /\/api\/super-admin\/crm\/operations/);
  assert.doesNotMatch(internal, /\/api\/influencers\//);
  assert.match(partner, /\/api\/influencers\//);
  assert.match(read("components/crm/CommercialPipeline.tsx"), /role="region" tabIndex=\{0\}/);
});
test("commercial results resolve on direct navigation and onboarding preserves the linked request", () => {
  assert.match(read("app/super-admin/analise/comercial/page.tsx"), /<CrmSection/);
  assert.match(read("components/super-admin/CommandCenterWorkspace.tsx"), /case "\/super-admin\/analise\/comercial": return <Crm/);
  assert.match(read("components/super-admin/InternalCrm.tsx"), /onboarding\?request=/);
  const onboarding = read("app/super-admin/onboarding/page.tsx");
  assert.match(onboarding, /searchParams.get\("request"\)/);
  assert.match(onboarding, /\.eq\("id", requestedId\)\.maybeSingle/);
  assert.match(onboarding, /if \(!cancelled\) setSelectedRequestSteps/);
});
