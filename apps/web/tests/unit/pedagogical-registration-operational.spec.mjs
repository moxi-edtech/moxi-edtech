import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL("../../"+path,import.meta.url),"utf8");
test("pedagogical teacher registration is exposed only after the purpose-bound SQL readiness probe",()=>{
 const page=read("src/app/escola/[id]/direccao/page.tsx");
 const list=read("src/app/escola/[id]/(portal)/professores/page.tsx");
 const form=read("src/components/professores/PedagogicalTeacherRegistration.tsx");
 const route=read("src/app/api/escolas/[id]/professores/create/route.ts");
 assert.match(page,/\[teacherRegistrationAllowed,teacherProfileRelease\]=showTeachers\?await Promise\.all\(\[\s*canRegisterPedagogicalTeacher\(db,authority,escolaId\)/);
 assert.match(page,/TeacherDirectoryScope value=\{\{canRegister:teacherRegistrationAllowed/);
 assert.match(list,/canRegister && <TeacherRegistrationForm[^\n]*academicOnly=\{academicScope\}/);
 assert.match(form,/<TeacherRegistrationForm.*academicOnly/);
 assert.match(route,/rawRole==='diretor_pedagogico'\|\|authority\?\.membershipRole==='diretor_pedagogico'/);
 assert.match(route,/body\.carga_contratual_minutos == null/);
 assert.match(route,/if\(pedagogicalRegistration\) return false/);
 assert.match(route,/pedagogicalTeacherRegistrationPreflight\(supabase as any,userEscolaId,body\.numero_bi/);
 assert.doesNotMatch(form,/localStorage|sessionStorage/);
});
test("production deployment carries every required academic release flag",()=>{
 const config=read("cloudflare.config.ts");
 const release=readFileSync(new URL("../../../../scripts/ci/cloudflare_release.py",import.meta.url),"utf8");
 const workflow=readFileSync(new URL("../../../../.github/workflows/cloudflare-production.yml",import.meta.url),"utf8");
 for(const flag of ["NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE","NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT","KLASSE_PEDAGOGICAL_COURSE_INSTALL_ENABLED","KLASSE_PEDAGOGICAL_CLASS_DEFINITIONS_ENABLED","KLASSE_PEDAGOGICAL_CALENDAR_SETTINGS_ENABLED"]){
   assert.ok(config.includes(flag+': bindings.text("true")'),flag);
   assert.ok(release.includes('"'+flag+'"'),flag);
 }
 assert.match(workflow,/NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE: "true"/);
 assert.match(workflow,/NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT: "true"/);
 const route=read("src/app/api/escolas/[id]/disciplinas/atomic-edit/route.ts");
 assert.match(route,/if \(!await academicFinanceReleaseReady\(db\)\) return academicFinanceReleaseUnavailable\(\);[\s\S]*?rpc\("curriculo_atomic_edit_v1"/);
});
