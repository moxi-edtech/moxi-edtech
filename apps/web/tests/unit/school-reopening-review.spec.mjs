import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=p=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
const sql=readFileSync(new URL("../../../../supabase/ops/candidates/school_reopening_review_read.sql",import.meta.url),"utf8");
test("approval requires current whole-scope evidence and uses existing conditional update",()=>{
 const route=src("app/api/secretaria/notas/reabertura/route.ts");
 assert.match(route,/if\(!parsed.data.review_revision\)/);
 assert.match(route,/approve_reviewed_reopening_v1/);
 assert.match(route,/p_revision:parsed.data.review_revision/);
 assert.match(route,/\.eq\("status", parsed.data.status === "EXPIRADO" \? "APROVADO" : "PENDENTE"\)/);
 assert.match(route,/\.neq\("user_id",auth.user.id\)\.gt\("expira_em"/);
 assert.match(sql,/a->'capabilities' \?& ARRAY\['grades.read','grades.reopen'\]/);
 assert.match(sql,/td.avaliacao_disciplina_id=r.disciplina_id/);
 assert.match(sql,/av.periodo_letivo_id=period_id/);
 assert.match(sql,/internal.matricula_curricular_eligible_v1/);
 assert.match(sql,/cc_security.allowed_aluno/);
 assert.match(sql,/LIMIT 50 OFFSET p_offset/);
 assert.doesNotMatch(sql,/INSERT INTO|UPDATE public\.|DELETE FROM/);
});
test("list only opens the review; approvals use evidence from the detail, not list",()=>{
 const panel=src("components/layout/operacoes/NotasReaberturaPanel.tsx");
 assert.match(panel,/Abrir pedido/);
 assert.match(panel,/params.set\("detail","1"\)/);
 assert.match(panel,/Aprovar reabertura/);
 assert.match(panel,/bg-klasse-gold/);
 assert.match(panel,/Motivo da decisão/);
 assert.doesNotMatch(panel,/Âmbito da autorização|não contém valores|selecciona alunos|pauta oficial histórica|fora do seu escopo|contexto curricular|alunos no escopo/);
 assert.match(panel,/review_revision:review\?\.revision/);
 assert.match(panel,/review.assessments.map/);
 assert.match(panel,/marks\[0\]\?\.valor\?\?"—"/);
 assert.match(panel,/seenRevision.current&&data.review.revision!==seenRevision.current/);
 assert.doesNotMatch(panel,/setInterval|\.channel\(/);
});

test("approval surfaces share the lesson-plan pattern without compliance text",()=>{
 const panel=src("components/layout/operacoes/NotasReaberturaPanel.tsx");
 const excecoes=src("components/escola/settings/ExcecoesPautaPanel.tsx");
 const provas=src("components/provas/ProvasWorkspace.tsx");
 const presentation=src("lib/academico/experience-presentation.ts");
 // list -> readable context grid -> Devolver/recusar with motivo / Aprovar gold
 assert.match(panel,/Abrir pedido/);
 assert.match(panel,/\["Professor",item\.professor_nome\],\["Turma",item\.turma_nome\],\["Disciplina",item\.disciplina_nome\]/);
 assert.match(panel,/Rejeitar/);
 assert.match(panel,/Aprovar reabertura/);
 assert.match(panel,/ReopeningValidityPicker/);
 assert.match(panel,/Nenhum pedido neste estado\./);
 assert.match(provas,/Devolver/);
 assert.match(provas,/Publicar prova/);
 for(const source of [panel,excecoes,provas,presentation]){
  assert.doesNotMatch(source,/Âmbito da autorização|não garante por si só|Não altera nenhuma nota|não altera o calendário|Sem autoridade para editar|ainda não está activa nesta escola|só fica disponível se a atribuição|confirmação é feita pelo servidor|não representa uma pauta oficial/i);
 }
});

test("validade escolhida por quem aprova: 1h/4h/24h ou data própria até 7 dias",()=>{
 const route=src("app/api/secretaria/notas/reabertura/route.ts");
 const admin=src("app/api/secretaria/notas/reabertura/administrativa/route.ts");
 const picker=src("components/layout/operacoes/ReopeningValidityPicker.tsx");
 const lib=src("lib/academico/reopening-validity.ts");
 assert.match(lib,/REOPENING_PRESET_HOURS = \[1, 4, 24\]/);
 assert.match(lib,/REOPENING_MAX_DAYS = 7/);
 assert.match(picker,/Até data\/hora/);
 assert.match(route,/approve_reviewed_reopening_v2/);
 assert.match(route,/resolveReopeningExpiry/);
 assert.doesNotMatch(route,/duracao_horas\?\?24/);
 assert.match(route,/Reabertura de notas aprovada/);
 assert.match(admin,/diretor_pedagogico/);
 assert.match(admin,/resolveReopeningExpiry/);
});
