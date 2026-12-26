import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAcademicReport, reportForDireccao, reportForProfessor, professorReportForEmail,
  parseAcademicEmailPayload, type AcademicClassSummary, type AcademicScopeSummary, type AcademicPautaRow,
} from "../../src/lib/notificacoes/academic-email-report";
import { renderAcademicEmail } from "../../src/lib/notificacoes/academic-email-render";

const classRow=(id:string, patch:Partial<AcademicClassSummary>={}):AcademicClassSummary=>({
  turma_id:id,turma_nome:`Turma ${id}`,turma_classe_num:12,turma_curso_nome:"Ciências Humanas",turma_turno:"M",turma_letra:id,
  alunos_total:3,alunos_com_avaliacao_completa:2,alunos_afectados:1,alunos_indisponiveis:0,
  pautas_total:1,pautas_concluidas:0,pautas_pendentes:1,pautas_indisponiveis:0,pautas_sem_alunos:0,...patch,
});
const pauta=(patch:Partial<AcademicPautaRow>={}):AcademicPautaRow=>({
  professorId:"prof-a",professorNome:"Professor Exemplo",turmaNome:"12-A",disciplinaNome:"História",estado:"notas_pendentes",
  componentesPrevistos:6,componentesPreenchidos:4,notasEmFalta:2,alunosSemNotas:1,alunosTotal:3,lancarUrl:"https://app.klasse.ao/professor/notas",...patch,
});
const reportInput=(rows:AcademicPautaRow[])=>({
  escolaId:"escola",escolaNome:"Escola Exemplo",ano:2026,periodoId:"p1",trimestre:2,dataSnapshot:"2026-12-20",prazoEfectivoEm:"2026-12-28",
  pautas:rows,resumo:{total:rows.length,concluidas:rows.filter(p=>p.estado==="concluida").length,porConcluir:rows.filter(p=>p.estado==="por_concluir").length,
  notasPendentes:rows.filter(p=>p.estado==="notas_pendentes").length,semAlunos:rows.filter(p=>p.estado==="sem_alunos").length,indisponivel:rows.filter(p=>p.estado==="indisponivel").length},
  dashboardUrl:"https://app.klasse.ao/notas",
});
const base={kind:"academic_email_report" as const,version:1 as const,to:"x@example.invalid",subject:"TESTE",todayLuanda:"2026-12-20"};
const one:AcademicScopeSummary={turmas_resumo:{total:1,concluidas:0,indisponiveis:0,sem_alunos:0},
  alunos_resumo:{total:3,com_avaliacao_completa:2,afectados:1,indisponiveis:0},
  pautas_resumo:{total:1,concluidas:0,pendentes:1,indisponiveis:0,sem_alunos:0},turmas:[classRow("A")]};
test("turmas e alunos: direcção total distinto, docente só âmbito próprio e nunca componentes",()=>{
  const scope:AcademicScopeSummary={turmas_resumo:{total:2,concluidas:1,indisponiveis:0,sem_alunos:0},
    alunos_resumo:{total:5,com_avaliacao_completa:4,afectados:1,indisponiveis:0}, // 6 inscrições, mas só 5 alunos distintos
    pautas_resumo:{total:2,concluidas:1,pendentes:1,indisponiveis:0,sem_alunos:0},turmas:[classRow("A"),classRow("B",{
      alunos_com_avaliacao_completa:3,alunos_afectados:0,pautas_concluidas:1,pautas_pendentes:0})]};
  const r=buildAcademicReport({...reportInput([pauta(),pauta({professorId:null,turmaNome:"12-B",estado:"concluida"})]),
    resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":one}});
  const d=reportForDireccao(r).report;
  assert.equal(d.resumoAcademico?.turmas.length,2);
  assert.equal(d.resumoAcademico?.turmas_mapa_total,2);
  assert.equal(d.professores.lista[0].resumoAcademico,null);
  const director={...base,audience:"direccao" as const,report:d};
  const teacher={...base,audience:"professor" as const,report:reportForProfessor(r),professor:professorReportForEmail(r.professores.lista[0])};
  const pd=parseAcademicEmailPayload(director),pt=parseAcademicEmailPayload(teacher);
  assert.ok(pd&&pt);
  const dh=renderAcademicEmail(pd),th=renderAcademicEmail(pt);
  assert.match(dh.text,/4 de 5 alunos com avaliação completa\./);assert.doesNotMatch(dh.text,/O progresso em números|Turmas concluídas:|Alunos com avaliação completa:|Pautas concluídas|% das pautas|Turmas indisponíveis: 0|Turmas sem alunos: 0/);
  assert.doesNotMatch(dh.html,/<td class="k-metric"/);
  assert.match(dh.text,/Turma A: 67% · 2 \/ 3 alunos com avaliação completa · Por concluir/);
  assert.match(dh.text,/Turma B: 100% · 3 \/ 3 alunos com avaliação completa · Concluída/);
  assert.equal((dh.html.match(/class="k-class-progress"/g)??[]).length,2);
  assert.doesNotMatch(th.text,/Nas suas turmas e disciplinas/);assert.match(th.text,/Turma A: 67% · 2 \/ 3 alunos com avaliação completa/);assert.doesNotMatch(th.text,/Turmas concluídas:|Alunos com avaliação completa:|Turma B|notas em falta/);
  assert.doesNotMatch(th.html,/<td class="k-metric"/);
  assert.doesNotMatch(dh.text,/notas em falta/);
  assert.equal((th.html.match(/class="k-class-progress"/g)??[]).length,1);
  assert.equal(parseAcademicEmailPayload({...teacher,report:{...teacher.report,resumoAcademico:d.resumoAcademico}}),null);
  assert.equal(parseAcademicEmailPayload({...director,report:{...d,resumoAcademico:{...d.resumoAcademico,turmas:[{...classRow("A"),aluno_id:"abc"}]}}}),null);
});
test("turmas e alunos: indisponível ou desconhecido não se torna completo nem zero",()=>{
  const un=classRow("B",{alunos_total:null,alunos_afectados:null,alunos_com_avaliacao_completa:null,alunos_indisponiveis:null,pautas_indisponiveis:1,pautas_pendentes:0});
  const scope:AcademicScopeSummary={turmas_resumo:{total:2,concluidas:0,indisponiveis:1,sem_alunos:0},
    alunos_resumo:{total:3,com_avaliacao_completa:2,afectados:1,indisponiveis:0},
    pautas_resumo:{total:2,concluidas:0,pendentes:1,indisponiveis:1,sem_alunos:0},turmas:[classRow("A"),un]};
  const input=reportInput([pauta(),pauta({estado:"indisponivel"})]);
  const report=buildAcademicReport({...input,resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":scope}});
  const d=reportForDireccao(report).report;
  const mail=renderAcademicEmail({...base,audience:"direccao",report:d});
  assert.match(mail.text,/2 de 3 alunos com avaliação completa\./);assert.match(mail.text,/Turmas indisponíveis: 1/);assert.doesNotMatch(mail.text,/Turmas concluídas:|Turmas sem alunos: 0/);
  assert.match(mail.text,/Turma B: Progresso por apurar · Alunos por apurar · Indisponível/);
  assert.doesNotMatch(mail.text,/Pautas concluídas|% das pautas/);
  assert.equal((mail.html.match(/class="k-class-progress"/g)??[]).length,1);
  const bad=buildAcademicReport({...input,resumoAcademico:{...scope,alunos_resumo:{...scope.alunos_resumo,com_avaliacao_completa:8}}});
  assert.equal(bad.resumoAcademico,null);
  const mismatch=buildAcademicReport({...input,resumoAcademico:one});
  assert.equal(mismatch.resumoAcademico,null);
  assert.match(renderAcademicEmail({...base,audience:"direccao",report:reportForDireccao(bad).report}).text,/Turmas concluídas: Por apurar/);
});
test("turmas e alunos: lista limitada e orçamento UTF-8 incluem aviso e CTA",()=>{
  const n=100;
  const scope:AcademicScopeSummary={turmas_resumo:{total:n,concluidas:0,indisponiveis:0,sem_alunos:0},
    alunos_resumo:{total:3*n,com_avaliacao_completa:2*n,afectados:n,indisponiveis:0},
    pautas_resumo:{total:n,concluidas:0,pendentes:n,indisponiveis:0,sem_alunos:0},
    turmas:Array.from({length:n},(_,i)=>classRow(String(i),{turma_nome:"&".repeat(300),turma_curso_nome:"&".repeat(300)}))};
  const report=buildAcademicReport({...reportInput(Array.from({length:n},()=>pauta())),resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":scope}});
  const director={...base,audience:"direccao" as const,report:reportForDireccao(report).report};
  const teacher={...base,audience:"professor" as const,report:reportForProfessor(report),professor:professorReportForEmail(report.professores.lista[0])};
  const expected=director.report.resumoAcademico;
  assert.equal(expected?.turmas.length,50);assert.equal(expected?.turmas_pendentes_total,n);
  assert.equal(teacher.professor.resumoAcademico?.turmas.length,50);
  for(const payload of [director,teacher]){
    const parsed=parseAcademicEmailPayload(payload);assert.ok(parsed);
    const rendered=renderAcademicEmail(parsed);assert.ok(Buffer.byteLength(rendered.html)<=80_000);
    const visible=(rendered.text.match(/67% · 2 \/ 3 alunos com avaliação completa · Por concluir/g)??[]).length;
    assert.ok(visible>0&&visible<=50);
    assert.match(rendered.text,new RegExp(`E mais ${n-visible} turmas`));
    assert.match(rendered.html,/www\.klasse\.ao/);
  }
});


test("100% dos alunos não implica fecho oficial; turma vazia não recebe barra",()=>{
  const all=classRow("A",{alunos_com_avaliacao_completa:3,alunos_afectados:0});
  const empty=classRow("E",{alunos_total:0,alunos_com_avaliacao_completa:0,alunos_afectados:0,pautas_sem_alunos:1,pautas_pendentes:0});
  const scope:AcademicScopeSummary={turmas_resumo:{total:1,concluidas:0,indisponiveis:0,sem_alunos:1},
    alunos_resumo:{total:3,com_avaliacao_completa:3,afectados:0,indisponiveis:0},
    pautas_resumo:{total:2,concluidas:0,pendentes:1,indisponiveis:0,sem_alunos:1},turmas:[all,empty]};
  const r=buildAcademicReport({...reportInput([pauta({estado:"por_concluir"}),pauta({estado:"sem_alunos"})]),resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":scope}});
  const d=reportForDireccao(r).report;
  assert.equal(d.resumoAcademico?.turmas_mapa_total,1);
  assert.equal(d.resumoAcademico?.turmas.length,1);
  const parsed=parseAcademicEmailPayload({...base,audience:"direccao",report:d});assert.ok(parsed);
  const mail=renderAcademicEmail(parsed);
  assert.match(mail.text,/Turma A: 100% · 3 \/ 3 alunos com avaliação completa · Por concluir/);
  assert.match(mail.text,/3 de 3 alunos com avaliação completa\./);assert.doesNotMatch(mail.text,/Turmas concluídas:/);
  assert.match(mail.text,/Turmas sem alunos: 1/);
  assert.doesNotMatch(mail.text,/Turma E|Pautas concluídas/);
  const teacher = renderAcademicEmail({...base,audience:"professor",report:reportForProfessor(r),professor:professorReportForEmail(r.professores.lista[0])});
  assert.match(teacher.text,/Turmas sem alunos: 1/);
  assert.doesNotMatch(teacher.text,/Turmas concluídas:|Alunos com avaliação completa:|Turma E/);
  const old= {...d.resumoAcademico!,turmas_mapa_total:undefined};
  assert.ok(parseAcademicEmailPayload({...base,audience:"direccao",report:{...d,resumoAcademico:old}}));
  const invalid={...d.resumoAcademico!,turmas_mapa_total:2};
  assert.equal(parseAcademicEmailPayload({...base,audience:"direccao",report:{...d,resumoAcademico:invalid}}),null);
});


test("barras por turma: categorias 0, 1–49, 50–89, 90–100 e modo escuro",()=>{
  const values=[0,1,49,50,89,90,100];
  const rows=values.map(p=>classRow(String(p),{alunos_total:100,alunos_com_avaliacao_completa:p,alunos_afectados:100-p}));
  rows.push(classRow("X",{alunos_total:null,alunos_com_avaliacao_completa:null,alunos_afectados:null,alunos_indisponiveis:null,pautas_pendentes:0,pautas_indisponiveis:1}));
  const count=values.reduce((a,b)=>a+b,0),total=values.length*100;
  const scope:AcademicScopeSummary={turmas_resumo:{total:rows.length,concluidas:0,indisponiveis:1,sem_alunos:0},
    alunos_resumo:{total,com_avaliacao_completa:count,afectados:total-count,indisponiveis:0},
    pautas_resumo:{total:rows.length,concluidas:0,pendentes:values.length,indisponiveis:1,sem_alunos:0},turmas:rows};
  const report=buildAcademicReport({...reportInput([...values.map(p=>pauta({estado:p===100?"por_concluir":"notas_pendentes"})),pauta({estado:"indisponivel"})]),resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":scope}});
  const teacher={...base,audience:"professor" as const,report:reportForProfessor(report),professor:professorReportForEmail(report.professores.lista[0])};
  const parsed=parseAcademicEmailPayload(teacher);assert.ok(parsed);
  const r=renderAcademicEmail(parsed);
  const tones=[["zero","#475569",0],["low","#DC2626",1],["low","#DC2626",49],["mid","#422006",50],["mid","#422006",89],["high","#1F6B3B",90],["high","#1F6B3B",100]] as const;
  for(const [tone,color,pct] of tones){
    assert.ok(r.html.includes(`class="k-pct-${tone}" width="52" align="right" valign="middle" style="width:52px;vertical-align:middle;text-align:right;white-space:nowrap;font-size:14px;line-height:1.2;font-weight:bold;color:${color};">${pct}%</td>`));
  }
  const fills=[["low","#DC2626",1],["low","#DC2626",49],["mid","#E3B23C",50],["mid","#E3B23C",89],["high","#1F6B3B",90],["high","#1F6B3B",100]] as const;
  for(const [tone,color,pct] of fills) assert.ok(r.html.includes(`class="k-fill-${tone}" width="${pct}%" bgcolor="${color}" style="background:${color};background-color:${color};`));
  assert.match(r.html,/class="k-track" width="100%" bgcolor="#e2e8f0" style="background:#e2e8f0;background-color:#e2e8f0;/);
  assert.match(r.html,/\.k-pct-low\{color:#FFFFFF !important;\}/);
  assert.match(r.html,/\.k-pct-mid\{color:#FFFFFF !important;\}/);
  assert.match(r.html,/\.k-pct-high\{color:#FFFFFF !important;\}/);
  assert.match(r.html,/\[data-ogsb\] \.k-fill-high\{background:#1F6B3B !important;background-color:#1F6B3B !important;\}/);
  // As cores e as contagens chegam juntas: não dependem só do CSS de cliente.
  assert.match(r.html,/class="k-fill-low" width="1%" bgcolor="#DC2626" style="background:#DC2626;background-color:#DC2626;/);
  assert.match(r.html,/class="k-fill-mid" width="50%" bgcolor="#E3B23C" style="background:#E3B23C;background-color:#E3B23C;/);
  assert.match(r.html,/class="k-fill-high" width="90%" bgcolor="#1F6B3B" style="background:#1F6B3B;background-color:#1F6B3B;/);
  assert.match(r.html,/\.k-fill-low\{background:#DC2626 !important;background-color:#DC2626 !important;\}/);
  assert.match(r.html,/\.k-fill-mid\{background:#E3B23C !important;background-color:#E3B23C !important;\}/);
  assert.match(r.html,/\.k-track\{background:#334155 !important;background-color:#334155 !important;\}/);
  assert.match(r.html,/bgcolor="#E3B23C" class="k-cta-bg" style="background:#E3B23C;background-color:#E3B23C;/);
  assert.match(r.html,/class="k-cta-text" style="display:inline-block;color:#422006;/);
  assert.match(r.html,/\.k-cta-text\{color:#422006 !important;\}/);
  assert.match(r.html,/\.k-cta-bg\{background:#E3B23C !important;background-color:#E3B23C !important;\}/);
  assert.match(r.text,/90% · 90 \/ 100 alunos com avaliação completa/);
  assert.equal((r.html.match(/class="k-class-progress"/g)??[]).length,values.length);
  assert.match(r.html,/class="k-class-progress" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border-collapse:collapse;margin:7px 0 4px;"><tr><td valign="middle" style="vertical-align:middle;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0;">/);
  assert.match(r.html,/<\/td><\/tr><\/table><\/td><td class="k-pct-low" width="52" align="right" valign="middle"/);
  assert.doesNotMatch(r.html,/<div class="k-pct-(?:low|mid|high)"/);
  assert.match(r.html,/<div class="k-pct-zero" style="font-size:13px;font-weight:bold;color:#475569;margin:7px 0 4px;">Por apurar<\/div>/);
  assert.doesNotMatch(r.html,/width="0%"/);
  assert.doesNotMatch(r.html,/display:\s*(?:inline-)?flex/);
  assert.match(r.text,/Turma X: Progresso por apurar · Alunos por apurar · Indisponível/);
  assert.match(r.text,/Turmas indisponíveis: 1/);
  assert.doesNotMatch(r.text,/Turmas concluídas:|Alunos com avaliação completa:/);
  assert.doesNotMatch(r.html,/<td class="k-metric"/);
});


test("direcção: resumo distinto desconhecido é uma única linha por apurar, sem cartões",()=>{
  const un=classRow("B",{alunos_total:null,alunos_afectados:null,alunos_com_avaliacao_completa:null,alunos_indisponiveis:null,pautas_indisponiveis:1,pautas_pendentes:0});
  const scope:AcademicScopeSummary={turmas_resumo:{total:1,concluidas:0,indisponiveis:1,sem_alunos:0},
    alunos_resumo:{total:null,com_avaliacao_completa:null,afectados:null,indisponiveis:null},
    pautas_resumo:{total:1,concluidas:0,pendentes:0,indisponiveis:1,sem_alunos:0},turmas:[un]};
  const r=buildAcademicReport({...reportInput([pauta({estado:"indisponivel"})]),resumoAcademico:scope});
  const parsed=parseAcademicEmailPayload({...base,audience:"direccao",report:reportForDireccao(r).report});assert.ok(parsed);
  const mail=renderAcademicEmail(parsed);
  assert.match(mail.text,/Total de alunos por apurar\./);
  assert.match(mail.text,/Turmas indisponíveis: 1/);
  assert.doesNotMatch(mail.text,/0 de 0|Turmas concluídas:|Turmas sem alunos: 0|O progresso em números/);
  assert.doesNotMatch(mail.html,/<td class="k-metric"/);
});




test("nome curto por turma: identidade cedo, curso e turno legíveis numa linha mobile",()=>{
  const rows=[
    classRow("A",{turma_classe_num:11,turma_curso_nome:"Ciências Humanas",turma_turno:"M"}),
    classRow("B",{turma_classe_num:11,turma_curso_nome:"Ciências Económicas e Jurídicas",turma_turno:"MATUTINO"}),
    classRow("D",{turma_classe_num:11,turma_curso_nome:"Ciências Físicas e Biológicas",turma_turno:"VESPERTINO"}),
    classRow("C",{turma_classe_num:12,turma_curso_nome:"Técnico de Comunicação Social",turma_turno:"N"}),
    classRow("E",{turma_classe_num:12,turma_curso_nome:"Curso muito comprido que não pertence ao catálogo <script>",turma_turno:"T"}),
    classRow("X",{turma_classe_num:null,turma_letra:null,turma_nome:"Turma experimental com nome longo <script>",turma_curso_nome:"",turma_turno:"M"}),
  ];
  const n=rows.length;
  const scope:AcademicScopeSummary={turmas_resumo:{total:n,concluidas:0,indisponiveis:0,sem_alunos:0},
    alunos_resumo:{total:3*n,com_avaliacao_completa:2*n,afectados:n,indisponiveis:0},
    pautas_resumo:{total:n,concluidas:0,pendentes:n,indisponiveis:0,sem_alunos:0},turmas:rows};
  const report=buildAcademicReport({...reportInput(rows.map(()=>pauta())),resumoAcademico:scope,resumoAcademicoPorProfessor:{"prof-a":scope}});
  for(const payload of [{...base,audience:"direccao" as const,report:reportForDireccao(report).report},
    {...base,audience:"professor" as const,report:reportForProfessor(report),professor:professorReportForEmail(report.professores.lista[0])}]){
    const parsed=parseAcademicEmailPayload(payload);assert.ok(parsed);
    const r=renderAcademicEmail(parsed);
    const names=[...r.html.matchAll(/class="k-text k-class-name" title="([^"]*)" style="([^"]*)">([^<]*)<\/div>/g)];
    assert.equal(names.length,n);
    for(const [, , style] of names){
      assert.match(style,/white-space:nowrap/);assert.match(style,/overflow:hidden/);assert.match(style,/text-overflow:ellipsis/);
      assert.match(style,/font-size:13px/);assert.match(style,/width:100%;max-width:100%/);
    }
    assert.match(r.html,/width:100%;table-layout:fixed;border-collapse:collapse/);
    assert.match(r.html,/\.k-class-name\{font-size:12px !important;\}/);
    const shortNames=names.map(n=>n[3]);
    assert.ok(shortNames.includes("11.ª A · Ciências Humanas · Manhã"));
    assert.ok(shortNames.includes("11.ª B · Econ. e Jurídicas · Manhã"));
    assert.ok(shortNames.includes("11.ª D · Físicas/Biológicas · Tarde"));
    assert.ok(shortNames.some(s=>s.startsWith("12.ª C · ") && s.includes("Téc. Com. Social") && s.includes("Noite")));
    assert.ok(shortNames.some(s=>s.startsWith("12.ª E · Tarde · Curso muito comprido")));
    assert.ok(shortNames.some(s=>s.startsWith("Manhã · Turma experimental") && !s.includes("ª")));
    assert.ok(names.some(n=>n[1].includes("Ciências Económicas e Jurídicas")));
    assert.match(r.text,/Ciências Económicas e Jurídicas/);
    assert.match(r.text,/Técnico de Comunicação Social/);
    assert.match(r.text,/Turma experimental com nome longo <script>/);
    assert.doesNotMatch(r.html,/<script>/i);
    assert.match(r.html,/&lt;script&gt;/);
  }
});



test("prazo prorrogado: só mostrar prazo efectivo, preservar qualificação por oferta",()=>{
  const r=buildAcademicReport({...reportInput([pauta()]),prazoOriginalEm:"2026-12-21",prazoEfectivoEm:"2026-12-28",prorrogado:true,prazoOfertaEspecifica:true,
    resumoAcademico:one,resumoAcademicoPorProfessor:{"prof-a":one}});
  for(const payload of [{...base,audience:"direccao" as const,report:reportForDireccao(r).report},
    {...base,audience:"professor" as const,report:reportForProfessor(r),professor:professorReportForEmail(r.professores.lista[0])}]){
    const parsed=parseAcademicEmailPayload(payload);assert.ok(parsed);
    assert.equal(parsed.report.prazoOriginalEm,"2026-12-21");
    const mail=renderAcademicEmail(parsed);
    for(const output of [mail.html,mail.text]){
      assert.match(output,/Prazo geral da escola: faltam 8 dias para o prazo \(prazo prorrogado\) \(28\/12\/2026\)/);
      assert.match(output,/Há prazos específicos por oferta/);
      assert.doesNotMatch(output,/Prazo original|21\/12\/2026/);
    }
  }
});

