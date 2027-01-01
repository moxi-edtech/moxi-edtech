import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const page = readFileSync("src/components/escola/settings/CurriculumConfigurationWorkspace.tsx", "utf8");
const editor = readFileSync("src/components/escola/settings/_components/DisciplinaModal.tsx", "utf8");
test("curriculum prioritizes courses and preserves contextual route and batch gate",()=>{
 assert.match(page,/Personalizar disciplinas/);
 assert.match(page,/Pesquisar cursos/);
 assert.match(page,/Pesquisar disciplinas/);
 assert.match(page,/SharedModalShell open/);
 assert.match(page,/buildContextualPortalHref/);
 assert.match(page,/NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE/);
 assert.ok(page.indexOf("filteredCourses.map") < page.indexOf("Estado da configuração académica e pendências"));
});
test("one submit chooses quick writer only when full fields have not changed",()=>{
 assert.match(editor,/Boolean\(onQuickSave\) && !fullFieldsChanged/);
 assert.match(editor,/groupTouched \|\| form.nome/);
 assert.match(editor,/form.is_avaliavel !== baseline.is_avaliavel/);
 assert.match(editor,/form.avaliacao.mode !== baseline.avaliacao.mode/);
 assert.match(editor,/onClick=\{useQuickWriter \? handleQuickSave : handleSave\}/);
 assert.match(editor,/!errors.class_ids/);
 assert.doesNotMatch(editor,/onClick=\{handleQuickSave\}/);
});

const shell = readFileSync("src/components/escola/settings/ConfigSystemShell.tsx", "utf8");
const navigation = readFileSync("src/lib/sidebarNav.ts", "utf8");
test("curriculum uses compact shell and both portals retain direct contextual access",()=>{
 assert.match(page,/embedded\s+compact/);
 assert.match(shell,/compactWorkspace \? \(embedded \? "w-full min-w-0 space-y-3"/);
 assert.match(shell,/Opções de configuração/);
 assert.match(navigation, /href: "\/escola\/\[escolaId\]\/admin\/configuracoes\/turmas",[^\n]*label: "Currículos"/);
 assert.match(navigation, /href: "\/escola\/\[escolaId\]\/operacoes\/configuracoes\/turmas",\s*label: "Turmas e currículo"/);
 assert.match(page,/ctx\?\.classesBase\?\.find/);
});

test("compact settings never hide the primary save or show empty options",()=>{
 assert.match(shell,/onSave && !compactSaveInOptions/);
 assert.match(shell,/compactSaveInOptions && onSave/);
 assert.match(shell,/hasCompactOptions && \(/);
 assert.match(shell,/compactWorkspace = compact && !showInternalMenu/);
 for(const route of ["fluxos/AcademicFlowSettingsWorkspace.tsx","excecoes/page.tsx","avancado/page.tsx","avaliacao/AvaliacaoUnificadaClient.tsx","_components/SistemaStatusContent.tsx","sandbox/page.tsx"]) {
  const source=readFileSync("src/app/escola/[id]/(portal)/admin/configuracoes/"+route,"utf8");
  assert.match(source,/showInternalMenu=\{false\} compact/);
  assert.doesNotMatch(source,/compactSaveInOptions/);
 }
 const financeiro=readFileSync("src/components/financeiro/DescontosAtrasosClient.tsx","utf8");
 assert.match(financeiro,/onClick=\{\(\) => void handleSave\(\)\}[^\n]*"Guardar"/);
});

import { buildClassCurriculumApplicationRequest } from "../../src/lib/academico/curriculo-operacao";
test("class apply is explicitly scoped and cannot rebuild or publish unrelated classes",()=>{
 assert.deepEqual(buildClassCurriculumApplicationRequest({cursoId:"course",classeId:"class",anoLetivoId:"year",version:4}),{cursoId:"course",anoLetivoId:"year",version:4,rebuildTurmas:false,confirmNoRebuildWithExistingTurmas:true,autoGenerateTurmas:false,syncMode:"additive",bulk:false,classeId:"class"});
 assert.match(page,/version: selectedClassDraft.version/);
 assert.match(page,/classeId: disciplineClassId/);
 assert.match(page,/onClick=\{handleApplySelectedClass\}/);
 assert.match(page,/fieldset disabled=\{modalActionLoading\}/);
 assert.match(page,/classApplyLock.current = true/);
 assert.doesNotMatch(page,/Rever e aplicar/);
});

test("single drawer embeds the discipline editor and gates atomic edits",()=>{
 assert.match(page,/SharedModalShell open presentation="drawer" mobileFullscreen/);
 assert.match(page,/closeDisabled=\{disciplinaModalOpen \|\| batchBusy \|\| modalActionLoading\}/);
 assert.match(page,/disciplinaModalOpen \? \(\s*<DisciplinaModal/);
 assert.match(page,/embedded\s+submitLabel=\{atomicEditSelected/);
 assert.match(page,/NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT/);
 assert.equal((page.match(/await handleAtomicEdit\(payload\)/g)??[]).length,2);
 assert.match(page,/disciplinas\/atomic-edit/);
 const candidate=readFileSync("../../supabase/migration_candidates/curriculum_atomic_edit_v1.sql","utf8");
 assert.match(candidate,/curriculo_ensure_editable_class/);
 assert.match(candidate,/curriculo_publish_atomic_v2/);
 assert.match(candidate,/IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION/);
 assert.match(candidate,/OWNER TO klasse_curriculum_writer/);
 assert.match(candidate,/status='draft'/);
});

test("the gated atomic class writer covers creation removal groups and evaluation settings",()=>{
 const candidate=readFileSync("../../supabase/migration_candidates/curriculum_atomic_edit_v1.sql","utf8");
 const api=readFileSync("src/app/api/escolas/[id]/disciplinas/atomic-edit/route.ts","utf8");
 for(const action of ["create","edit","remove","group"]){assert.ok(candidate.includes("'"+action+"'"));assert.ok(api.includes('z.literal("'+action+'")'));assert.ok(page.includes('action:"'+action+'"'));}
 assert.match(candidate,/CURRICULO_REMOVAL_REVIEW_REQUIRED/);assert.match(candidate,/CURRICULO_EVALUATION_REVIEW_REQUIRED/);
 assert.match(candidate,/ON CONFLICT\(escola_id,nome_norm\) DO NOTHING/);assert.match(candidate,/curso_curriculo_id=v_draft_id/);
 assert.match(candidate,/curriculo_publish_atomic_v2\(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id\)/);
 assert.match(page,/mutationLock.current=true/);
 assert.match(candidate,/v_group_result:=public.curriculo_assign_cohort_group/);
 assert.match(page,/groupManagedSeparately=\{atomicEditSelected\}/);
 assert.match(editor,/!groupManagedSeparately && form.classificacao === "optativa"/);
});

test("atomic candidate is one coherent transaction and checks exact canonical cohort writer",()=>{
 const candidate=readFileSync("../../supabase/migration_candidates/curriculum_atomic_edit_v1.sql","utf8");
 const baseline=readFileSync("../../supabase/migration_candidates/curriculum_template_first_atomic.sql","utf8");
 const fixture=readFileSync("../../supabase/ops/tests/curriculum_director_policy_fixture.sql","utf8");
 assert.equal((candidate.match(/^COMMIT;$/gm)??[]).length,1);
 assert.equal((candidate.match(/^BEGIN;$/gm)??[]).length,1);
 assert.equal((candidate.match(/^CREATE FUNCTION public\.curriculo_atomic_edit_v1\(/gm)??[]).length,1);
 for(const tag of ["$preflight$","$group_preflight$","$expected_group$","$batch$","$body$"]) assert.equal(candidate.split(tag).length,3);
 const expected=candidate.split("$expected_group$")[1];
 const original=baseline.match(/CREATE OR REPLACE FUNCTION public\.curriculo_assign_cohort_group\([\s\S]*?AS \$batch\$([\s\S]*?)\$batch\$;/)?.[1];
 const installed=fixture.match(/CREATE OR REPLACE FUNCTION public\.curriculo_assign_cohort_group\([\s\S]*?AS \$batch\$([\s\S]*?)\$batch\$;/)?.[1];
 assert.ok(original);
 assert.equal(expected,original);
 assert.equal(installed,original);
});

test("group exits are explicit, gated and share the atomic publication boundary",()=>{
 const candidate=readFileSync("../../supabase/migration_candidates/curriculum_atomic_edit_v1.sql","utf8");
 const api=readFileSync("src/app/api/escolas/[id]/disciplinas/atomic-edit/route.ts","utf8");
 const choice=readFileSync("src/components/escola/settings/_components/CurricularChoiceEditor.tsx","utf8");
 assert.match(candidate,/CURRICULAR_GROUP_EXIT_REQUIRED/);
 assert.match(candidate,/CURRICULAR_GROUP_LIVE_REVIEW_REQUIRED/);
 assert.match(candidate,/cardinality\(v_ids\)=1/);
 assert.match(candidate,/v_count\+v_exit_count<>cardinality\(v_removed\)/);
 assert.match(candidate,/v_exits->>m\.disciplina_id::text='remove'/);
 assert.match(candidate,/v_group_result:=public\.curriculo_assign_cohort_group/);
 assert.match(api,/exits:z\.record/);
 assert.match(choice,/outgoing\.every/);
 assert.match(choice,/Dissolver esta escolha/);
 assert.match(page,/allowRemoval=\{atomicEditEnabled&&Boolean\(officialClass\)&&!selectedClassDraft\}/);
});


test("embedded discipline editor delegates scrolling to its host and keeps standalone scrolling",()=>{
 const modalShell=readFileSync("src/components/ui/ModalShell.tsx","utf8");
 assert.match(modalShell,/data-modal-scroll=""[^\n]*overflow-y-auto/);
 assert.ok(editor.includes('embedded ? "flex min-w-0 w-full flex-col rounded-xl bg-card"'));
 assert.ok(editor.includes('embedded ? "min-w-0 px-4 py-4 space-y-4 sm:px-6" : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-4 sm:px-6"'));
 assert.ok(editor.includes('embedded ? "border-t border-border bg-card px-4 py-3 space-y-2 sm:px-6" : "shrink-0 max-h-[38dvh] overflow-y-auto'));
});
