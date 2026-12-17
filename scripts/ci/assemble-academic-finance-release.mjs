// Assemble only the reviewed incremental candidates. No historical replay.
// Usage: node scripts/ci/assemble-academic-finance-release.mjs > release.sql
import {readFileSync} from "node:fs";
const dir=new URL("../../supabase/migration_candidates/",import.meta.url);
const read=name=>readFileSync(new URL(name+".sql",dir),"utf8");
function unwrap(sql){
 const start=sql.indexOf("BEGIN;");
 if(start<0||!sql.trimEnd().endsWith("COMMIT;"))throw Error("Unexpected candidate transaction");
 return sql.slice(start+6).trimEnd().slice(0,-7);
}
export function assembleAcademicFinanceRelease({stage=false}={}){
 let finance=unwrap(read("onboarding_finance_due_atomic_v2"));
 if(stage){
  const anchor="CREATE FUNCTION internal.apply_school_tuition_due_policy_v1(";
  if(finance.split(anchor).length!==2)throw Error("Unexpected finance candidate");
  finance=finance.replace(anchor,"CREATE OR REPLACE FUNCTION internal.apply_school_tuition_due_policy_v1(");
 }
 const guard=stage?`DO $stage$ BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.turmas) OR EXISTS(SELECT 1 FROM public.alunos) OR EXISTS(SELECT 1 FROM public.cursos) OR EXISTS(SELECT 1 FROM public.financeiro_tabelas) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
 IF md5(pg_get_functiondef('internal.apply_school_tuition_due_policy_v1(uuid,uuid,integer,integer,integer,jsonb,uuid)'::regprocedure)) IS DISTINCT FROM '630a08182d1009ac2af257ea9367227c' THEN RAISE EXCEPTION 'STAGE_FINANCE_BASELINE_DRIFT'; END IF;
 END $stage$;`:`DO $production$ BEGIN
 IF to_regprocedure('internal.apply_school_tuition_due_policy_v1(uuid,uuid,integer,integer,integer,jsonb,uuid)') IS NOT NULL OR to_regprocedure('public.klasse_academic_finance_release_v1()') IS NOT NULL THEN RAISE EXCEPTION 'ACADEMIC_FINANCE_RELEASE_ALREADY_INSTALLED'; END IF;
 END $production$;`;
 return ["BEGIN;","SET LOCAL lock_timeout='3s';","SET LOCAL statement_timeout='30s';",guard,read("curriculum_assessment_impact_v1"),finance,unwrap(read("retire_auto_teacher_assignment")),read("academic_finance_release_marker_v1"),"COMMIT;"].join("\n");
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]) process.stdout.write(assembleAcademicFinanceRelease({stage:process.argv.includes("--stage")}));
