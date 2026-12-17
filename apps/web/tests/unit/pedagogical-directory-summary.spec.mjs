import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");
test("scoped teacher directory enriches only the authorised page and never returns identity secrets", () => {
 const sql=read("supabase/ops/candidates/pedagogical_teacher_directory_summary_v1.sql");
 assert.match(sql,/assert_pedagogical_private_reader\(p_school,'teachers.read'\)/);
 assert.match(sql,/base:=public.klasse_pedagogical_teachers_page_v1\(p_school,p_query,p_page,p_limit\)/);
 assert.match(sql,/cc_security.allowed_turma\(p_school,t.id,v_year_number\)/);
 assert.match(sql,/v_credentials AND p.user_id IS DISTINCT FROM auth.uid\(\)/);
 assert.match(sql,/THEN u.last_sign_in_at IS NOT NULL END AS has_login/);
 assert.match(sql,/teacher_weekly_load_internal\(p_school,v_year,p.professor_id\)/);
 assert.doesNotMatch(sql,/'(?:email|last_login|numero_bi|telefone|carga_contratual_minutos)',/);
});
test("shared directory enables equivalent controls using verified fields, not UI role guesses", () => {
 const ui=read("apps/web/src/app/escola/[id]/(portal)/professores/page.tsx");
 assert.match(ui,/contagemAcessosCompleta \? ativos : "—"/);
 assert.match(ui,/p\.atribuicoes !== undefined && !hasAtrib/);
 assert.match(ui,/onReset=\{!academicScope \|\| p\.credentials_allowed \?/);
 const reader=read("apps/web/src/lib/professores/academic-read.ts");
 assert.match(reader,/rpc\("klasse_pedagogical_teacher_directory_v1", args\)/);
 assert.match(reader,/\["PGRST202", "42883"\]\.includes\(response.error\?\.code/);
});
