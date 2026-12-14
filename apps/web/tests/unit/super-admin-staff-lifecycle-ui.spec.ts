import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),"utf8");

test("Super Admin uses the canonical staff writer, never archive and cleanup",()=>{
  const sql=read("../../../../supabase/ops/candidates/super_admin_staff_lifecycle_ui.sql");
  const route=read("../../src/app/api/super-admin/users/lifecycle/route.ts");
  const legacy=read("../../src/app/api/super-admin/users/delete/route.ts");
  assert.match(sql,/actor uuid:=auth\.uid\(\)/);
  assert.match(sql,/public\.klasse_auth_session_live\(\)/);
  assert.match(sql,/public\.klasse_password_rotation_status\(\)/);
  assert.match(sql,/u\.id=p_user AND u\.deleted_at IS NULL AND lower\(u\.email\)=lower\(trim\(p_email\)\) FOR UPDATE/);
  assert.match(sql,/public\.school_staff_lifecycle_v1\(actor,p_school,p_email/);
  assert.match(sql,/target\.school_id IS DISTINCT FROM p_school/);
  assert.match(sql,/target\.manageable IS DISTINCT FROM true/);
  assert.match(sql,/public\.audit_logs/);
  assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role/);
  assert.match(route,/client\.auth\.getUser\(\)/);
  assert.match(route,/global_staff_lifecycle_by_id_v1/);
  assert.match(route,/data\?\.userId!==userId\|\|data\?\.active!==ativo/);
  assert.doesNotMatch(route,/SERVICE_ROLE|actorId:/);
  assert.match(legacy,/USE_STAFF_LIFECYCLE/);
  assert.doesNotMatch(legacy,/move_profile_to_archive|\.delete\(\)/);
});

test("UI displays server-proven staff state and never deletes the visible suspended row",()=>{
  const ui=read("../../src/components/super-admin/UsuariosListClient.tsx");
  const list=read("../../src/app/api/super-admin/users/list/route.ts");
  const update=read("../../src/app/api/super-admin/users/update/route.ts");
  assert.match(list,/global_staff_lifecycle_directory_v1/);
  assert.match(list,/ativo:row\.active===true,manageable:row\.manageable===true/);
  assert.match(ui,/u\.manageable === true && typeof u\.ativo === "boolean"/);
  assert.match(ui,/userId:u\.id, escolaId:u\.escola_id, email:u\.email, ativo:nextActive/);
  assert.match(ui,/setLifecycleRevision\(n=>n\+1\)/);
  assert.match(ui,/Suspenso/);
  assert.match(ui,/Reactivar/);
  assert.doesNotMatch(ui,/\/api\/super-admin\/users\/delete|handleDelete/);
  assert.match(update,/targetStaff\?\.active===false/);
});
