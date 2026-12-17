import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const src=(p)=>fs.readFileSync(path.join(process.cwd(),"src",p),"utf8");
const sql=fs.readFileSync(path.join(process.cwd(),"../../supabase/ops/candidates/pedagogical_teacher_profile_management.sql"),"utf8");
test("selected profile access fails closed and uses the same editor and transactional writer",()=>{
 const page=src("components/institutional-access/DirectorAcademicTeacherList.tsx");
 const cards=src("components/professores/AcademicTeacherCards.tsx");
 const legacy=src("app/escola/[id]/(portal)/professores/page.tsx");
 const edit=src("app/api/escolas/[id]/professores/[profileId]/update/route.ts");
 assert.match(page,/canManageProfile=\{profileRelease\?\.status==="OK"\}/);
 assert.match(cards,/canManageProfile&&<button/);
 assert.match(cards,/<TeacherProfileEditDialog/);
 assert.match(legacy,/<TeacherProfileEditDialog/);
 assert.match(edit,/readPedagogicalTeacherProfile/);
 assert.match(edit,/update_teacher_details_atomic/);
 assert.match(edit,/profile_revision/);
});
test("credential actions are purpose bound and do not create another account",()=>{
 const access=src("components/professores/TeacherProfileAccessActions.tsx");
 assert.match(access,/\/usuarios\/resend/);
 assert.match(access,/\/reset-password/);
 assert.doesNotMatch(access,/\/create/);
 assert.match(access,/if\(flight\.current\|\|!allowed\)return/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.klasse_pedagogical_teacher_profile_actor_v1\(uuid,uuid\) FROM PUBLIC,anon,authenticated,service_role/);
 assert.match(sql,/klasse_teacher_credentials_target_v1\(school,NEW.id\)/i);
 assert.match(sql,/cc_security\.is_enforced\(p_school\) IS FALSE/);
});
