import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = p => readFileSync(new URL("../../src/" + p, import.meta.url), "utf8");
test("single internal CRM retains the original pipeline and retires partner entrypoints", () => {
  const internal = read("components/super-admin/InternalCrm.tsx");
  const partner = read("app/parceiros/[codigo]/page.tsx");
  assert.match(internal, /<CommercialPipeline leads=\{data.leads\}/);
  assert.match(partner, /redirect\("\/crm\/equipa"\)/);
  assert.match(internal, /\/api\/super-admin\/crm\/operations/);
  assert.doesNotMatch(internal, /\/api\/influencers\//);
  assert.doesNotMatch(partner, /\/api\/influencers\//);
  assert.match(read("app/parceiros/page.tsx"), /redirect\("\/crm\/equipa"\)/);
  assert.match(read("lib/sidebarNav.ts"), /href: "\/super-admin\/crm", label: "CRM"/);
  assert.match(read("components/crm/CommercialPipeline.tsx"), /role="region" tabIndex=\{0\}/);
});
test("commercial results resolve on direct navigation and onboarding preserves the linked request", () => {
  assert.match(read("app/super-admin/analise/comercial/page.tsx"), /<CrmSection/);
  assert.match(read("components/super-admin/CommandCenterWorkspace.tsx"), /case "\/super-admin\/analise\/comercial": return <Crm/);
  assert.match(read("components/super-admin/CommercialImplementation.tsx"), /onboardingAdminPath\(value.id\)/);
  assert.match(read("app/api/super-admin/crm/leads/[id]/route.ts"), /\.eq\("id",requestId\)\.eq\("crm_lead_id",id\)/);
  assert.match(read("lib/crm/school-links.ts"), /onboarding\?request=/);
  const onboarding = read("app/super-admin/onboarding/page.tsx");
  assert.match(onboarding, /searchParams\?\.get\("request"\)/);
  assert.match(onboarding, /\.eq\("id", requestedId\)\.eq\("crm_intake_only",false\)\.maybeSingle/);
  assert.match(onboarding, /if \(!cancelled\) setSelectedRequestSteps/);
});
test("commercial commands, files and proposal rendering use the authenticated CRM boundary", () => {
  const detail=read("app/api/super-admin/crm/leads/[id]/route.ts");
  const proposal=read("app/api/super-admin/crm/leads/[id]/proposal/route.ts");
  for(const content of [detail,proposal]) {
    assert.match(content,/await requireCrmRoute\(\)/);
    assert.match(content,/auth.area!=="admin"/);
    assert.doesNotMatch(content,/influencerSession/);
    assert.match(content,/auth.supabase/);
  }
  assert.match(detail,/rpc\("crm_commercial_command"/);
  assert.match(proposal,/createSignedUrl\(path,60/);
  assert.match(proposal,/validMagic\(bytes,file.type\)/);
  assert.match(read("app/crm/proposta/preview/page.tsx"),/fetch\(`\/api\/super-admin\/crm\/leads\//);
  const fiche=read("components/super-admin/CommercialLeadFiche.tsx");
  assert.match(fiche,/post\("convert",\{\}/);
  assert.match(fiche,/post\("note",\{notes:note\}/);
});


test("prepared intake preserves commercial editing but cannot publish conditions", () => {
  const proposal=read("app/api/super-admin/crm/leads/[id]/proposal/route.ts");
  assert.match(proposal,/lead.data.archived_at\|\|lead.data.converted_at/);
  assert.match(proposal,/\.eq\("crm_lead_id",id\)\.eq\("crm_intake_only",true\)/);
  assert.match(read("app/api/super-admin/crm/operations/route.ts"),/\.is\("converted_at", null\)/);
  assert.match(read("components/super-admin/InternalCrm.tsx"),/modal.lead.converted_at/);
  const terms=read("app/api/super-admin/onboarding/[id]/condicoes/route.ts");
  assert.match(terms,/if \(row.crm_intake_only\) return json\(.*409\)/);
  assert.match(terms,/\.eq\("crm_intake_only",false\)/);
  const preview=read("app/crm/proposta/preview/page.tsx");
  assert.match(preview,/taxa_original:String\(l.taxa_ativacao_original/);
  assert.match(preview,/trial > 0 &&/);
});
