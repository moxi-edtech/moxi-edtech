import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { formatHorarioTurmaNome } from "../../src/utils/formatters";
import { slotsOverlap, resourceConflicts, type LessonSlot } from "../../src/lib/horarios/temporal-conflicts";
import { mapSlots } from "../../src/hooks/useHorarioData";
import { buildTurnoTemplate } from "../../src/lib/horarios/turno-template";
import { buildImportTemplate, parseTimetableMatrix } from "../../src/lib/horarios/import-matrix";
import { diffTimetablePublication, formatPublishedAt, timetablePublicationImpactLines, timetablePublicationLine } from "../../src/lib/horarios/timetable-publication-state";

const slot = (id: string, dia_semana: number, inicio: string, fim: string): LessonSlot => ({ id, dia_semana, inicio, fim });
const slots = [
  slot("a", 1, "13:00:00", "13:45:00"),
  slot("b", 1, "13:30:00", "14:15:00"),
  slot("c", 1, "13:45:00", "14:30:00"),
  slot("d", 2, "13:00:00", "13:45:00"),
];
const byId = new Map(slots.map((s) => [s.id, s]));

test("horários: different slot IDs overlapping on the same day collide", () => {
  assert.equal(slotsOverlap(slots[0]!, slots[1]!), true);
  assert.equal(slotsOverlap(slots[0]!, slots[2]!), false);
  assert.equal(slotsOverlap(slots[0]!, slots[3]!), false);
  assert.deepEqual(resourceConflicts(
    [{ slot_id: "a", professor_id: "p", sala_id: "s" }],
    [{ slot_id: "b", professor_id: "p", sala_id: "s" }],
    byId,
  ), [
    { slot_id: "a", professor_id: "p", kind: "professor" },
    { slot_id: "a", sala_id: "s", kind: "sala" },
  ]);
});

test("horários: consecutive lessons and optional assignments do not create false conflicts", () => {
  assert.deepEqual(resourceConflicts(
    [{ slot_id: "a", professor_id: "p", sala_id: "s" }],
    [{ slot_id: "c", professor_id: "p", sala_id: "s" }, { slot_id: "b", professor_id: "other", sala_id: null }],
    byId,
  ), []);
  assert.deepEqual(resourceConflicts([{ slot_id: "a" }], [{ slot_id: "b" }], byId), []);
});

test("horários: conflict reports deduplicate same resource at the same time", () => {
  const other = { slot_id: "b", professor_id: "p" };
  assert.deepEqual(resourceConflicts([{ slot_id: "a", professor_id: "p" }], [other, other], byId),
    [{ slot_id: "a", professor_id: "p", kind: "professor" }]);
});

test("horários: interval never becomes an editable lesson slot", () => {
  const result = mapSlots([
    { ...slots[0]!, turno_id: "tarde", ordem: 1, is_intervalo: false },
    { ...slots[1]!, turno_id: "tarde", ordem: 2, is_intervalo: true },
  ]);
  assert.equal(result.slotLookup["Segunda-1"], "a");
  assert.equal(result.slotLookup["Segunda-2"], undefined);
  assert.equal(result.slots[1]?.tipo, "intervalo");
});

test("horários: editor and API guard the selected shift and incomplete reads", () => {
  const page = readFileSync("src/components/escola/horarios/HorarioEditor.tsx", "utf8");
  const route = readFileSync("src/app/api/escolas/[id]/horarios/quadro/route.ts", "utf8");
  assert.match(page, /rawSlots\.filter\(\(slot\) => slot\.turno_id === turnoId\)/);
  assert.match(route, /\.eq\('turno_id', expectedShift\)/);
  assert.match(route, /count !== \(data \|\| \[\]\)\.length/);
  assert.match(route, /resourceConflicts\(payload/);
});

test("horários: published version is not a draft save target and saved version is reused", () => {
  const route = readFileSync("src/app/api/escolas/[id]/horarios/quadro/route.ts", "utf8");
  const page = readFileSync("src/components/escola/horarios/HorarioEditor.tsx", "utf8");
  const version = readFileSync("src/app/api/secretaria/turmas/[id]/horario/versao/route.ts", "utf8");
  assert.match(route, /p_versao_id: sourceStatus === 'draft' \? sourceVersionId : null/);
  assert.match(page, /setVersion\(\{ scope: versionScope, id: persistedVersion \}\)/);
  assert.match(version, /savedDraft\?\.id \?\? publicada\?\.id/);
});

test("horários: configura a semana do Curtume com seis tempos e intervalo sem duplicar aulas", () => {
  const template = buildTurnoTemplate({inicio:"13:00",aulas:6,minutos:45,pausaApos:3,pausaMinutos:15,intervaloEntre:5,dias:[1,2,3,4,5],turno:"tarde"});
  assert.equal(template.items.length,35);
  assert.equal(template.items.filter(i=>!i.is_intervalo).length,30);
  assert.deepEqual(template.preview.map(i=>[i.inicio,i.fim,i.is_intervalo]),[
    ["13:00","13:45",false],["13:50","14:35",false],["14:40","15:25",false],
    ["15:25","15:40",true],["15:40","16:25",false],["16:30","17:15",false],["17:20","18:05",false],
  ]);
});

test("horários: template rejeita dias repetidos e fim depois da meia-noite",()=>{
  const config={inicio:"23:30",aulas:2,minutos:45,pausaApos:1,pausaMinutos:0,intervaloEntre:5,dias:[1],turno:"noite"};
  assert.throws(()=>buildTurnoTemplate(config),/meia-noite/);
  assert.throws(()=>buildTurnoTemplate({...config,inicio:"18:00",dias:[1,1]}),/Verifique/);
});

const excelSlots=[{id:"a",dia_semana:1,ordem:1,inicio:"13:00:00",fim:"13:45:00"},{id:"b",dia_semana:2,ordem:1,inicio:"13:00:00",fim:"13:45:00"},{id:"break",dia_semana:1,ordem:2,inicio:"13:45:00",fim:"14:00:00",is_intervalo:true}];
const subjects=[{id:"mat",disciplina:"Matemática"},{id:"lp",disciplina:"Língua Portuguesa"}];

test("horários: Excel importa apenas correspondências exactas e aceita acentos equivalentes",()=>{
  const rows=buildImportTemplate(excelSlots);
  rows[1]![1]="MATEMATICA";rows[1]![2]="Língua Portuguesa";
  const result=parseTimetableMatrix(rows,excelSlots,subjects);
  assert.deepEqual(result.errors,[]);
  assert.deepEqual(result.grid,{"Segunda-1":"mat","Terça-1":"lp"});
});

test("horários: Excel rejeita disciplina desconhecida, intervalo e células duplicadas",()=>{
  const rows=[["Horário","Segunda","Terça","Quarta","Quinta","Sexta"],["13:00-13:45","Matemática","???","","",""],["13:00-13:45","Matemática","","","",""],["13:45-14:00","Matemática","","","",""]];
  const result=parseTimetableMatrix(rows,excelSlots,subjects);
  assert.equal(result.errors.length,3);
  assert.equal(result.count,1);
});

test("horários: validação é anterior à criação da versão e nunca chama a RPC de escrita",()=>{
  const route=readFileSync("src/app/api/escolas/[id]/horarios/quadro/route.ts","utf8");
  const cas=route.indexOf("if(parsed.data.expected_revision!==undefined){");
  const validation=route.indexOf("if (mode === 'validate') {");
  const create=route.indexOf("supabase.rpc('ensure_horario_versao'");
  assert.ok(cas>=0&&validation>cas&&create>validation);
  const casBranch=route.slice(cas,route.indexOf("// This delegation does not include draft overwrite",cas));
  const modeGuard=casBranch.indexOf("if(!['draft','publish'].includes(parsed.data.mode??'')");
  const casWrite=casBranch.indexOf("supabase.rpc('upsert_quadro_horarios_versao_atomic'");
  assert.ok(modeGuard>=0&&casWrite>modeGuard);
  assert.match(casBranch.slice(modeGuard,casWrite),/return NextResponse\.json\(\{ok:false,error:'Contexto de edição inválido.'/);
  const legacy=route.slice(validation);
  const legacyWrite=legacy.indexOf(".rpc('upsert_quadro_horarios_versao_atomic'");
  assert.ok(legacyWrite>create-validation);
  assert.match(route.slice(validation,create),/return NextResponse\.json\(\{ ok: true, validated: true/);
});

test("horários: entrada consolidada não cria rascunhos; regeneração integral confirmada preserva o horário oficial",()=>{
  const overview=readFileSync("src/app/api/escolas/[id]/horarios/overview/route.ts","utf8");
  const page=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const auto=readFileSync("src/app/api/escolas/[id]/horarios/auto/route.ts","utf8");
  assert.match(overview,/\.eq\("ano_letivo_id", year\.id\)/);
  assert.doesNotMatch(overview,/\.(?:insert|update|upsert|delete)\s*\(/);
  // The delegated copy lookup may use only the existing read-only scoped
  // snapshot RPC. Reject unknown or dynamic RPCs, not just known writers.
  assert.equal([...overview.matchAll(/\.rpc\s*\(/g)].length,1);
  assert.match(overview,/\.rpc\("pedagogical_timetable_editor_v1",\{p_escola_id:escolaId,p_turma_id:copyFor,p_ano_letivo_id:year\.id\}\)/);
  assert.match(overview,/hasPedagogicalCapability\(supabase,escolaId,"schedules.manage",auth.user.id\)/);
  assert.match(overview,/if\(scopeError\|\|!scope\)return NextResponse\.json/);
  const shared=readFileSync("src/lib/horarios/generate-timetable-draft.ts","utf8");
  assert.match(shared,/overwrite_unlocked:false/);
  assert.match(shared,/current_items:\[\]/);
  assert.match(shared,/dry_run:true/);
  const generate=page.slice(page.indexOf("const handleAutoCompletar ="),page.indexOf("const requestTeacherAssignment="));
  assert.ok(generate.indexOf("await confirm(")>=0&&generate.indexOf("await confirm(")<generate.indexOf("await generateTimetableDraft("));
  assert.match(generate,/filledSlots > 0/);
  assert.doesNotMatch(generate,/filledSlots >= totalSlots/);
  assert.ok(generate.indexOf("if (!proposal.items.length)")<generate.indexOf("editGrid(proposal.grid,resources)"));
  assert.doesNotMatch(auto,/\.insert\(|\.update\(|\.delete\(/);
  assert.match(auto,/quadroRows\[i\]\.turma_id===body\.turma_id/);
  assert.match(shared,/if\(!key\|\|grid\[key\]/);
  assert.match(auto,/\.eq\("status","publicada"\)/);
  assert.match(page,/if \(ok\) editGrid\(\{\}\)/);
  assert.match(page,/horario\/pdf\?inline=1/);
});

test("horários: workspace remains mounted behind the editor and setup dialogs",()=>{
  const page=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const roster=page.indexOf("<HorariosWorkspace turmas=");
  const editor=page.indexOf("<Dialog open={Boolean(turmaId)}");
  const setup=page.indexOf("<Dialog open={showWizard}");
  assert.ok(roster>=0&&editor>roster&&setup>editor);
  assert.doesNotMatch(page,/if \(showWizard\) \{\s*return/);
  assert.doesNotMatch(page,/href=\{slotsHref\}/);
  assert.match(page,/if \(autoDraftDirty\) \{\s*warning\("Guarde o rascunho primeiro"/);
  assert.match(page,/if \(setupBusyRef\.current\) return;/);
  assert.match(page,/onCloseAutoFocus=\{event=>\{event\.preventDefault\(\);editorTriggerRef\.current\?\.focus\(\{preventScroll:true\}\)\}\}/);
});
test("horários: resource and advanced time operations use guarded dialogs",()=>{
  const board=readFileSync("src/components/escola/horarios/SchedulerBoard.tsx","utf8");
  const slots=readFileSync("src/components/escola/horarios/wizard/StepSlots.tsx","utf8");
  assert.match(board,/<Dialog open onOpenChange=\{open=>\{if\(!open&&!saving\)onClose\(\)\}\}/);
  assert.match(board,/await onAssignProfessor\(assigningProfessor, professorId\) !== false/);
  assert.match(slots,/<Dialog open=\{advancedOpen\|\|standaloneEditor\} onOpenChange=\{open=>\{if\(!open\)void closeAdvanced\(\)\}\}/);
  assert.match(slots,/const closeAdvanced=async\(\)=>\{\s*if\(savingSlot\)return/);
  assert.match(slots,/if\(\(advancedOpen\|\|standaloneEditor\)&&advancedDirty&&/);
  assert.match(slots,/setAdvancedSlots\(slots\.map/);
  assert.match(slots,/slots\.some\(s=>!updatedIds\.has\(s\.id\)\)/);
  assert.match(slots,/onBusyChange\?\.\(true\)/);
});

test("horários: workspace and secretaria share one editor and no independent writer",()=>{
  const page=readFileSync("src/app/escola/[id]/(portal)/horarios/quadro/page.tsx","utf8");
  const modal=readFileSync("src/components/secretaria/TurmaHorarioModal.tsx","utf8");
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  assert.match(page,/<HorarioEditor\/>/);
  assert.match(modal,/<HorarioEditor key=\{turma.id\} escolaId=\{escolaId\} initialTurmaId=\{turma.id\}/);
  assert.doesNotMatch(modal,/fetch\(|handleSave|handleAutoComplete/);
  assert.match(editor,/if \(embedded && nextTurmaId === null\) \{ onClose\?\.\(\); return; \}/);
  assert.match(editor,/onUpdated\?\.\(\)/);
});


test("horários: compact viewport uses a day editor with shared grid and persistent actions",()=>{
 const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
 const board=readFileSync("src/components/escola/horarios/SchedulerBoard.tsx","utf8");
 assert.match(board,/new ResizeObserver\(measure\)/);
 assert.match(board,/node.clientWidth < 960/);
 assert.match(board,/layout === "day" \|\| \(layout === "auto" && compact\)/);
 assert.match(board,/aria-label="Dia da semana"/);
 assert.match(board,/aria-pressed=\{activeDay===dia\}/);
 assert.match(board,/const key=activeDay\+"-"\+tempo.id/);
 assert.match(board,/tempo.intervalosPorDia\[activeDay\].*tempo.tipo==="intervalo"\)return/);
 assert.match(board,/slotLookup\?\.\[key\]\?/);
 assert.match(board,/onChange=\{event=>handleSelectSlot\(key,event.target.value\|\|null\)\}/);
 assert.match(board,/min-h-11 w-full min-w-0/);
 assert.match(board,/\(conflictReasons\[key\] \?\? \[\]\).join/);
 assert.match(editor,/h-\[100dvh\] w-screen/);
 assert.match(editor,/<SchedulerBoard\s+externalActions/);
 assert.match(editor,/<TimetableActionBar>[\s\S]*?onSave=\{\(\)=>void handleSalvar\(grid\)\}[\s\S]*?onPublish=\{\(\)=>void handlePublicar\(grid\)\}/);
 assert.match(editor,/aria-label="Selecionar turma"/);
 const workspace=readFileSync("src/components/escola/horarios/HorariosWorkspace.tsx","utf8");
 assert.match(workspace,/space-y-2 p-2 md:hidden/);
 assert.match(workspace,/hidden overflow-x-auto md:block/);
});

test("horários: explicit bootstrap uses atomic writes; curriculum and onboarding do not mutate schedules", () => {
  const auto = readFileSync("src/app/api/escola/[id]/admin/setup/auto-resolve/route.ts","utf8");
  assert.match(auto,/rpc\('prepare_base_horarios'/);
  assert.match(auto,/rpc\('apply_base_horarios_bulk'/);
  const bulk = readFileSync("../../supabase/migrations/20280127000000_school_base_horarios_bulk.sql","utf8");
  const apply = bulk.slice(bulk.indexOf("CREATE OR REPLACE FUNCTION public.apply_base_horarios_bulk("));
  assert.match(apply,/PERFORM public\.horario_assert_writer\(p_escola_id\)/);
  assert.match(apply,/PERFORM public\.horario_guard_row_lock\(p_escola_id\)/);
  assert.match(apply,/t\.id = v_turma_id AND t\.escola_id = p_escola_id/);
  assert.match(apply,/hv\.status = 'publicada'/);
  assert.match(apply,/public\.ensure_horario_versao\(p_escola_id, v_turma_id, NULL, 'draft'\)/);
  assert.match(apply,/public\.upsert_quadro_horarios_versao_atomic\(\s*p_escola_id, v_turma_id, v_version, v_items, true\s*\)/);
  assert.doesNotMatch(apply,/\b(?:INSERT INTO|DELETE FROM|UPDATE)\s+public\.(?:quadro_horarios|horario_versoes)\b/i);
  for (const path of [
    "src/app/api/escola/[id]/admin/setup/auto-resolve/route.ts",
    "src/app/api/escola/[id]/admin/curriculo/publish/route.ts",
    "src/app/api/escolas/[id]/onboarding/core/finalize/route.ts",
  ]) {
    const source=readFileSync(path,"utf8");
    if (!path.includes("/auto-resolve/")) {
      // Curriculum publication and onboarding only report readiness.
      // Timetable mutations belong to the explicit scheduling workflow.
      assert.doesNotMatch(source,/rpc\(['"](?:upsert_quadro_horarios_versao_atomic|ensure_horario_versao|horario_auto_configurar_cargas|apply_base_horarios_bulk|prepare_base_horarios)['"]/);
      assert.doesNotMatch(source,/\.from\(['"]horario_slots['"]\)\s*\.(?:insert|upsert|delete|update)\(/);
    }
    assert.doesNotMatch(source,/\.from\('quadro_horarios'\)\s*\.(?:insert|delete|update)\(/);
    assert.doesNotMatch(source,/\.from\('horario_versoes'\)\s*\.update\(\{ status: 'publicada'/);
  }
  const route=readFileSync("src/app/api/escolas/[id]/horarios/quadro/route.ts","utf8");
  assert.match(route,/\.eq\('status', 'draft'\)\.select\('id'\)/);
  assert.match(route,/HORARIO_RETRY/);
});

test("horários: show full course, class, group and night shift instead of internal code",()=>{
  const turma={nome:"CCH-11-N-F",turma_codigo:"CCH-11-N-F",turno:"N",curso:{nome:"Ciências Humanas"},classe:{nome:"11.ª Classe"}};
  assert.equal(formatHorarioTurmaNome(turma),"Ciências Humanas — 11.ª Classe — Turma F (Noite)");
  assert.equal(formatHorarioTurmaNome({...turma,nome:"Ciências Humanas — 11.ª F"}),"Ciências Humanas — 11.ª F");
  assert.equal(formatHorarioTurmaNome({nome:null,turma_codigo:"opaque-123"}),"Nome não definido");
  assert.equal(formatHorarioTurmaNome({turma_code:"CCH-11-N-F",curso:{nome:"Ciências Humanas"},classe:{nome:"11.ª Classe"}}),"Ciências Humanas — 11.ª Classe — Turma F (Noite)");
});
test("horários: keep full name and errors visible outside collapsed options",()=>{
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const workspace=readFileSync("src/components/escola/horarios/HorariosWorkspace.tsx","utf8");
  assert.match(editor, /DialogTitle className="whitespace-normal break-words[^"]*">\{selectedTurma \? formatHorarioTurmaNome\(selectedTurma\)/);
  assert.match(editor,/label: formatHorarioTurmaNome\(turma\)/);
  assert.match(editor,/nome:formatHorarioTurmaNome\(t\)/);
  assert.match(workspace,/const turmaLabel = formatHorarioTurmaNome/);
  assert.doesNotMatch(editor,/turma_codigo\s*\|\|/);
  const errors=editor.indexOf("[baseError,turmaError,versionError,saveError].filter");
  const options=editor.indexOf("<TimetableMoreOptions>");
  const end=editor.indexOf("</TimetableMoreOptions>",options);
  assert.ok(errors>=0&&errors<options&&end>options);
  const tools=readFileSync("src/components/escola/horarios/TimetableEditingTools.tsx","utf8");
  assert.ok(editor.slice(options,end).includes("<TimetableEditingTools"));
  for(const action of ["Importar Excel","Copiar de outra turma","Histórico","Limpar edição"])assert.ok(tools.includes(action));
  assert.ok(editor.indexOf("<SchedulerBoard",end)>end);
});

test("horários: quadro compacto retains exceptional times, conflicts and accessible editing", () => {
  const board = readFileSync("src/components/escola/horarios/SchedulerBoard.tsx", "utf8");
  const editor = readFileSync("src/components/escola/horarios/HorarioEditor.tsx", "utf8");
  assert.match(board, /showTime=\{hasDifferentTimes \|\| \(horarios\[dia\] && horarios\[dia\] !== tempo\.labelDefault\)\}/);
  assert.match(board, /!aula && showTime/);
  assert.match(board, /hasConflict && conflictReason\?\.length/);
  assert.match(board, /\x60Adicionar disciplina: \$\{dia\}/);
  assert.match(board, /\x60Acções da aula: \$\{aula\.disciplina\}/);
  assert.match(board, /Trocar disciplina</);
  assert.match(board, /aria-label="Pesquisar disciplinas"/);
  assert.match(board, /visibleDisciplines\.map/);
  assert.match(editor, /Referências curriculares/);
  assert.doesNotMatch(editor, /Opcionais para publicar/);
});

test("setup preview returns before canonical write and stale plans are rejected", () => {
  const route = readFileSync("src/app/api/escola/[id]/admin/setup/auto-resolve/route.ts","utf8");
  const prepare = route.indexOf("if (parsed.data.preview) {");
  const verify = route.indexOf("parsed.data.expected_plan !== plan");
  const apply = route.indexOf("rpc('apply_base_horarios_bulk'");
  assert.ok(prepare > route.indexOf("resolveSetupAccess({"));
  assert.ok(prepare < verify && verify < apply);
  assert.match(route,/auth\.user\.id, escolaId, normalized/);
  assert.match(route,/status:409/);
  const ui=readFileSync("src/app/escola/[id]/(portal)/admin/configuracoes/_components/SistemaStatusContent.tsx","utf8");
  // The old bulk endpoint retains its preview contract; Sistema now opens
  // the existing editor and never invokes the mutating prepare RPC on entry.
  assert.doesNotMatch(ui,/auto-resolve|preview:true/);
  const panel=readFileSync("src/components/escola/horarios/PendingTimetableResolution.tsx","utf8");
  assert.match(panel,/<HorarioEditor[^>]*inlineContext/);
  assert.match(panel,/pendingIds=\{editable\}/);
  assert.match(panel,/t.status==="sem_horario"\|\|t.status==="rascunho"/);
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  assert.match(editor,/inlineContext\?\{only_unpublished:true\}/);
  const quadro=readFileSync("src/app/api/escolas/[id]/horarios/quadro/route.ts","utf8");
  assert.match(quadro,/p_only_unpublished:true/);

  assert.match(ui,/Aguarda professores/);
});

test("horários: both portals reuse compact chrome without changing writer contracts",()=>{
 const dg=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
 const dp=readFileSync("src/components/institutional-access/DirectorTimetableEditor.tsx","utf8");
 const chrome=readFileSync("src/components/escola/horarios/TimetableEditingTools.tsx","utf8");
 const pending=readFileSync("src/components/escola/horarios/TimetablePendingActions.tsx","utf8");
 for(const portal of [dg,dp]){
  for(const component of ["TimetableSummary","TimetableMoreOptions","TimetableActionBar","TimetablePendingActions","SchedulerBoard","TimetableEditorActions","TimetableUndoRedo"])assert.ok(portal.includes("<"+component),component);
  assert.match(portal,/saveTimetableRevision/);
  assert.match(portal,/useTimetableDraftPersistence/);
 }
 assert.match(chrome,/role="status"/);
 assert.match(chrome,/sticky bottom-0/);
 assert.match(chrome,/<details className="group/);
 assert.match(pending,/<details className="group"/);
 assert.ok(pending.indexOf("{issue&&<div")<pending.indexOf("<details"));
 assert.match(pending,/max-h-60.*overflow-y-auto/);
 assert.match(dg,/onRequestTurmaSala=\{inlineContext\|\|quickOpen \? undefined : \(\)=>void openQuickRoom\(\)\}/);
 assert.doesNotMatch(dp,/onRequestTurmaSala=|onAssignTurmaSala=/);
});

test("horários N1: estado e sala uma vez, conflitos com salto, ferramentas agrupadas",()=>{
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const board=readFileSync("src/components/escola/horarios/SchedulerBoard.tsx","utf8");
  const tools=readFileSync("src/components/escola/horarios/TimetableEditingTools.tsx","utf8");
  // 1: header carries no state/sala; summary is the single source
  assert.doesNotMatch(editor,/timetableStateLabels\[horarioStatus\]\} · \{selectedTurma/);
  assert.match(editor,/<TimetableSummary[^>]*version=\{publicationLine\}/);
  // 4: turma selector in header, before the summary; undo/redo beside the action bar
  assert.ok(editor.indexOf('aria-label="Selecionar turma"')<editor.indexOf("<TimetableSummary"));
  assert.ok(editor.indexOf("<TimetableUndoRedo")>editor.indexOf("<TimetableActionBar>"));
  assert.match(tools,/<span>Ferramentas<\/span>/);
  assert.doesNotMatch(tools,/Mais opções/);
  for(const group of ["Editar","Trazer de fora","Consultar"])assert.ok(tools.includes('label:"'+group+'"'),group);
  // 2+3+7: no duplicated sala/conflict alerts in the board; sala action beside sala
  assert.doesNotMatch(board,/StatusAlerts/);
  assert.match(board,/Definir sala/);
  assert.doesNotMatch(board,/Arraste para o quadro\./);
  assert.match(board,/data-timetable-slot/);
  assert.match(board,/klasse:timetable-jump-to-conflict/);
  assert.match(editor,/firstTimetableConflict\(conflictSlots,diasSemana\)/);
  assert.match(tools,/export function firstTimetableConflict/);
  // 5: single pending list, renamed curriculum action, no repeated allocation numbers
  assert.match(editor,/Aplicar cargas a todas as turmas/);
  assert.doesNotMatch(editor,/Publicar Currículo/);
  assert.doesNotMatch(editor,/disc\.temposAlocados\}\/\{disc\.temposTotal/);
  assert.match(editor,/Sem pendências curriculares\./);
  // 6+7: proposals discreet inside Ferramentas; PDF note is contextual title only
  assert.ok(editor.indexOf("Propostas do director de turma")>editor.indexOf("<TimetableMoreOptions>"));
  assert.doesNotMatch(editor,/PDF da versão publicada\./);
  assert.match(tools,/title:"PDF da versão publicada"/);
});

test("horários N2: montagem por clique, teclado, conflito com acções e um só editor de tempos",()=>{
  const board=readFileSync("src/components/escola/horarios/SchedulerBoard.tsx","utf8");
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const director=readFileSync("src/components/institutional-access/DirectorTimetableEditor.tsx","utf8");
  const stepSlots=readFileSync("src/components/escola/horarios/wizard/StepSlots.tsx","utf8");
  const slotsConfig=readFileSync("src/components/escola/horarios/SlotsConfig.tsx","utf8");
  // 1+5: disciplina na mão, Esc larga, setas/Enter/Delete, Ctrl+Z/Y do dono do histórico
  assert.match(board,/na mão — clique nos tempos para colocar em sequência/);
  assert.match(board,/aria-pressed=\{selected\}/);
  assert.match(board,/event\.key === "Escape" && selectedAula/);
  assert.match(board,/ArrowUp: "up"/);
  assert.match(board,/event\.key === "Delete" \|\| event\.key === "Backspace"/);
  assert.match(board,/closest\("input, select, textarea/);
  for(const consumer of [editor,director])assert.match(consumer,/onUndo=\{(?:undoGrid|undoEdit)\} onRedo=\{(?:redoGrid|redoEdit)\}/);
  // 2: progresso com denominador só quando há carga; completa esmaece sem nova cor
  assert.match(board,/sem carga definida/);
  assert.match(board,/progress\.complete && !selected && !isDragging \? "opacity-60"/);
  // 3: conflito em texto junto à célula com Trocar/Desfazer, nunca só em title
  assert.doesNotMatch(board,/title=\{conflictReason/);
  assert.match(board,/>Trocar</);
  assert.match(board,/Acima da carga prevista/);
  // 4: lote com prévia e confirmação, só tempos livres
  assert.match(board,/Só tempos livres são preenchidos; nenhum tempo ocupado é substituído/);
  assert.match(board,/Aplicar \{batchPreview\.plan\.changes\.length\} tempo\(s\)/);
  // 6: alvos e texto mínimos nas superfícies de montagem
  assert.doesNotMatch(board,/text-\[9px\]|text-\[10px\]/);
  assert.match(board,/col-span-2 min-h-11 whitespace-normal/);
  assert.doesNotMatch(slotsConfig,/text-\[10px\]/);
  // 7: um só formulário de template e um só caminho de edição de tempos
  assert.match(slotsConfig,/export function TurnoTemplateForm/);
  assert.match(stepSlots,/<TurnoTemplateForm/);
  assert.match(slotsConfig,/<TurnoTemplateForm/);
  assert.doesNotMatch(stepSlots,/showAddModal|handleAddSlot/);
  assert.match(slotsConfig,/Adicionar tempo de segunda a sexta/);
  // confirmação de impacto e verificação pós-gravação continuam no StepSlots
  assert.match(stepSlots,/Alterar tempos existentes\?/);
  assert.match(stepSlots,/await verifySaved\(changed,json\.slot_id_map\?\?\{\}\)/);
  assert.match(stepSlots,/row\.id === \(idMap\[wanted\.id\] \?\? wanted\.id\)/);
  assert.match(stepSlots,/await verifySaved\(items\)/);
});

test("horários N3: diferença rascunho/publicado conta alterados, adicionados, removidos e sem professor",()=>{
  const published=[
    {slot_id:"a",disciplina_id:"math",professor_id:"p1",sala_id:"s1"},
    {slot_id:"b",disciplina_id:"bio",professor_id:"p2",sala_id:"s1"},
    {slot_id:"c",disciplina_id:"hist",professor_id:null,sala_id:null},
  ];
  const next=[
    {slot_id:"a",disciplina_id:"math",professor_id:"p1",sala_id:"s1"},
    {slot_id:"b",disciplina_id:"quim",professor_id:"p3",sala_id:"s1"},
    {slot_id:"d",disciplina_id:"geo",professor_id:null,sala_id:null},
  ];
  const diff=diffTimetablePublication(published,next);
  assert.deepEqual(
    {added:diff.added,removed:diff.removed,changed:diff.changed,unchanged:diff.unchanged,withoutTeacher:diff.withoutTeacher,first:diff.firstPublication},
    {added:1,removed:1,changed:1,unchanged:1,withoutTeacher:1,first:false},
  );
  assert.deepEqual(new Set(diff.subjectsAffected),new Set(["bio","quim","hist","geo"]));
  assert.deepEqual(new Set(diff.teachersAffected),new Set(["p2","p3"]));
  // campo ausente na leitura publicada não inventa alteração de professor/sala
  const partial=diffTimetablePublication([{slot_id:"a",disciplina_id:"math"}],next.slice(0,1));
  assert.equal(partial.changed,0);
  // primeira publicação: tudo adicionado, sem fingir comparação
  const first=diffTimetablePublication(null,next);
  assert.equal(first.firstPublication,true);
  assert.equal(first.added,3);
  assert.equal(first.withoutTeacher,1);
});

test("horários N3: linha de estado única com data só quando a leitura a traz",()=>{
  assert.equal(formatPublishedAt("2026-12-12T08:41:00.000Z"),"12 dez, 09:41");
  assert.equal(formatPublishedAt(null),null);
  assert.equal(formatPublishedAt("não é data"),null);
  assert.equal(
    timetablePublicationLine({status:"publicado",publishedAt:"2026-12-12T08:41:00.000Z",hasUnpublishedChanges:true}),
    "Publicado em 12 dez, 09:41 · tens alterações por publicar",
  );
  assert.equal(
    timetablePublicationLine({status:"publicado",publishedAt:"2026-12-12T08:41:00.000Z"}),
    "Publicado em 12 dez, 09:41",
  );
  assert.equal(timetablePublicationLine({status:"publicado",hasUnpublishedChanges:true}),"Publicado · tens alterações por publicar");
  assert.equal(timetablePublicationLine({status:"rascunho",draftSaved:true}),"Nunca publicado · rascunho guardado");
  assert.equal(timetablePublicationLine({status:"sem_horario"}),"Nunca publicado · sem rascunho guardado");
});

test("horários N3: folha declara impacto, validação do servidor e impossibilidade de retirar",()=>{
  const diff=diffTimetablePublication(
    [{slot_id:"a",disciplina_id:"math",professor_id:"p1",sala_id:null}],
    [{slot_id:"a",disciplina_id:"bio",professor_id:null,sala_id:null}],
  );
  const lines=timetablePublicationImpactLines({
    diff,
    subjectNames:new Map([["math","Matemática"],["bio","Biologia"]]),
    teacherNames:new Map([["p1","Ana"]]),
    conflicts:2,
    pending:["Pendências da geração por resolver: 1."],
  }).join("\n");
  assert.match(lines,/1 tempo\(s\) alterado\(s\), 0 adicionado\(s\), 0 removido\(s\)/);
  assert.match(lines,/Disciplinas afectadas: Matemática, Biologia\./);
  assert.match(lines,/Professores afectados: Ana\./);
  assert.match(lines,/Tempos sem professor: 1\./);
  assert.match(lines,/Conflitos por resolver: 2\./);
  assert.match(lines,/verificados pelo servidor ao publicar/);
  assert.match(lines,/não é possível retirar o horário pela interface/);
  const validated=timetablePublicationImpactLines({diff,serverValidated:true}).join("\n");
  assert.match(validated,/Validação do servidor concluída sem conflitos neste momento/);
  const unavailable=timetablePublicationImpactLines({diff:null}).join("\n");
  assert.match(unavailable,/Não foi possível comparar com a versão publicada/);
  assert.doesNotMatch(unavailable,/Sem diferenças/);
});

test("horários N3: todos os caminhos de publicar passam pela folha e prova só após servidor",()=>{
  const editor=readFileSync("src/components/escola/horarios/HorarioEditor.tsx","utf8");
  const director=readFileSync("src/components/institutional-access/DirectorTimetableEditor.tsx","utf8");
  const workspace=readFileSync("src/components/escola/horarios/HorariosWorkspace.tsx","utf8");
  const proposals=readFileSync("src/components/shared/TimetableProposals.tsx","utf8");
  const tools=readFileSync("src/components/escola/horarios/TimetableEditingTools.tsx","utf8");
  for(const surface of [editor,director]){
    assert.match(surface,/timetablePublicationImpactLines\(\{diff/);
    assert.match(surface,/readTimetableVersionItems\(/);
    assert.match(surface,/details,confirmLabel: ?"Publicar horário"|details,confirmLabel:"Publicar horário"/);
    assert.match(surface,/Ver como o professor vê/);
    assert.match(surface,/showProposals=\{false\}/);
    assert.doesNotMatch(surface,/O novo horário ficará disponível nos portais/);
  }
  // validação do servidor existente antes da folha; conflitos bloqueiam
  assert.ok(editor.indexOf('submitQuadro(nextGrid,"validate"')<editor.indexOf("timetablePublicationImpactLines({diff"));
  assert.match(editor,/validation\.current\.conflicts>0/);
  // prova e próxima turma só depois de sucesso do servidor
  assert.ok(editor.indexOf('const published=await submitQuadro(nextGrid,"publish")')<editor.indexOf("setPublishedProof({scope:versionScope})"));
  assert.match(editor,/Próxima turma por publicar:/);
  assert.match(editor,/nextTurmaToPublish=contextualTurmas\.find/);
  // workspace e pendências não publicam: sem segundo caminho nem lote fingido
  assert.doesNotMatch(workspace,/Publicar|onPublish|handlePublicar/);
  // proposta aceite fica visível no editor e não fecha ao publicar
  assert.match(proposals,/onAccepted\?\.\(acceptedItem\)/);
  assert.match(editor,/Proposta aceite em tratamento:/);
  assert.match(editor,/Publicar não fecha a proposta automaticamente/);
  // despublicar declarado honestamente no histórico partilhado
  assert.match(tools,/Não é possível retirar um horário publicado pela interface; para corrigir, publique uma nova versão/);
});


test("discipline inventory keeps rows intrinsically sized and long subject names wrap",()=>{
 const board=readFileSync("src/components/escola/horarios/SchedulerBoard.tsx","utf8");
 assert.match(board,/data-discipline-list className="[^"]*auto-rows-max content-start items-start[^"]*overflow-y-auto/);
 assert.match(board,/data-discipline-card className=\{\x60w-full min-w-0 min-h-11/);
 assert.match(board,/min-w-0 flex-1 break-words \[overflow-wrap:anywhere\][^"]*">\{aula.disciplina\}/);
});


test("Director timetable has one room control at the top and no per-lesson footer",()=>{
 const editor=readFileSync("src/components/institutional-access/DirectorTimetableEditor.tsx","utf8");
 const workspace=readFileSync("src/components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx","utf8");
 assert.doesNotMatch(editor,/Salas por tempo lectivo|Distribuição da carga lectiva/);
 assert.ok(editor.indexOf("<RoomQuickEditor")<editor.indexOf("<SchedulerBoard"));
 assert.match(editor,/showRoomControl=\{false\}/);
 assert.match(editor,/items\.map\(i=>\(\{\.\.\.i,sala_id:room\.id\}\)\)/);
 assert.match(workspace,/title=\{turma\.nome\} onBack=/);
});

test("aula conjunta requires explicit peer, same subject, teacher, room and exact time",()=>{
 const peer={slot_id:"a",turma_id:"B",disciplina_id:"D",professor_id:"P",sala_id:"R"};
 const current={...peer,turma_id:"A",aula_conjunta_turma_id:"B"};
 assert.deepEqual(resourceConflicts([current],[peer],byId),[]);
 for(const bad of [
   {...current,aula_conjunta_turma_id:null},
   {...current,aula_conjunta_turma_id:"C"},
   {...current,disciplina_id:"OTHER"},
   {...current,sala_id:"OTHER"},
   {...current,slot_id:"b"},
   {...current,turma_id:"B"},
 ]) assert.ok(resourceConflicts([bad],[peer],byId).length>0);
 assert.ok(resourceConflicts([current],[{...peer,turma_id:"C"}],byId).length>0);
 assert.deepEqual(resourceConflicts([peer],[current],byId),[]);
});

test("moving a break on one day does not remove a lesson in the same row on another day",()=>{
 const {slots,slotLookup}=mapSlots([
  {id:"break",turno_id:"matinal",dia_semana:3,ordem:2,inicio:"09:15",fim:"09:35",is_intervalo:true},
  {id:"lesson",turno_id:"matinal",dia_semana:2,ordem:2,inicio:"09:15",fim:"10:00",is_intervalo:false},
 ]);
 assert.equal(slots[0]?.tipo,"aula");
 assert.deepEqual(slots[0]?.intervalosPorDia,{"Quarta":true});
 assert.equal(slotLookup["Quarta-2"],undefined);
 assert.equal(slotLookup["Terça-2"],"lesson");
});
